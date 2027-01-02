/*
 * Planer Obstaw v1.6.2
 *
 * Plac → Masowe wsparcie: planuje obstawę z wielu wiosek tak, żeby wojska wyszły z nich równo,
 * i wpisuje kolejne partie do formularza gry. Na profilu wioski otwiera masowe wsparcie z tym celem.
 *
 * Skrypt niczego nie wysyła. Każdą partię wysyłasz sam przyciskiem gry „Wysyłanie wsparcia”.
 * Czyta tylko otwartą stronę, bez zapytań do serwera. Plan i postęp zapisuje w pamięci
 * przeglądarki (localStorage), osobno dla świata, konta i celu.
 *
 * EN: plans support from many villages (Rally point → Mass support) and fills in the game form.
 * It never sends anything by itself.
 */
(function () {
	'use strict';

	// Kolejność jest zapisana w planach gracza – nowe jednostki dopisuj tylko na końcu
	const UNITS = ['spear', 'sword', 'archer', 'heavy', 'spy', 'axe', 'light'];
	const OFF = ['axe', 'light'];
	const DEF = UNITS.filter(u => u !== 'spy');   // wszystko, co liczy się do obstawy
	const WEIGHT = { spear: 1, sword: 1, archer: 1, heavy: 4, spy: 0, axe: 1, light: 1 };
	// Względny czas rekrutacji (build_time z konfiguracji świata, poziom 1, prędkość 1).
	// Koszary: piki, miecze, łuki, topory. Stajnia: CK, LK, zwiad. Budynki rekrutują równolegle.
	const BUILD = { spear: 1020, sword: 1500, archer: 1800, heavy: 3600, spy: 900, axe: 1320, light: 1800 };
	const BUILDING = { spear: 'b', sword: 'b', archer: 'b', heavy: 's', spy: 's', axe: 'b', light: 's' };
	// Partie wg prędkości; zwiad idzie osobno.
	const SPEED_GROUPS = [['spear', 'archer', 'axe'], ['sword'], ['heavy'], ['light'], ['spy']];

	const zeros = () => Object.fromEntries(UNITS.map(u => [u, 0]));
	const deffOf = (s, w) => DEF.reduce((a, u) => a + (s[u] || 0) * (w[u] || 0), 0);
	// Czas odbudowy wioski = dłuższy z dwóch budynków (sekundy przy poziomie 1).
	const rebuildOf = s => Math.max(
		s.spear * BUILD.spear + s.sword * BUILD.sword + s.archer * BUILD.archer + s.axe * BUILD.axe,
		s.heavy * BUILD.heavy + s.light * BUILD.light + s.spy * BUILD.spy);

	// Ile wojsk wioska może oddać: włączona jednostka, okno dotarcia, rezerwa, maks. % stanu.
	function capsOf(row, o) {
		const cap = zeros();
		for (const u of UNITS) {
			if (!o.enabled[u]) { continue; }
			const t = row.times[u];
			if ((o.before != null || o.after != null) && t == null) { continue; }
			if (o.before != null && o.now + t > o.before) { continue; }
			if (o.after != null && o.now + t < o.after) { continue; }
			const n = row.counts[u] || 0;
			cap[u] = Math.max(0, Math.min(n - (o.reserve[u] || 0), Math.floor(n * o.maxPct / 100)));
		}
		return cap;
	}

	// Podział liczby całkowitej proporcjonalnie do wag (metoda największych reszt).
	function apportion(total, weights) {
		const sum = weights.reduce((a, b) => a + b, 0);
		if (!sum || total <= 0) { return weights.map(() => 0); }
		const raw = weights.map(w => total * w / sum);
		const out = raw.map(Math.floor);
		let left = total - out.reduce((a, b) => a + b, 0);
		raw.map((r, i) => ({ i, f: r - out[i] })).sort((a, b) => b.f - a.f || a.i - b.i)
			.forEach(({ i }) => { if (left > 0 && weights[i] > 0) { out[i]++; left--; } });
		return out;
	}

	// Kopiec min (indeksy wiosek wg bieżącego obciążenia budynku).
	function makeHeap(key) {
		const a = [];
		const up = i => { while (i > 0) { const p = (i - 1) >> 1; if (key(a[p]) <= key(a[i])) { break; } [a[p], a[i]] = [a[i], a[p]]; i = p; } };
		const down = i => {
			for (;;) {
				const l = 2 * i + 1, r = l + 1; let m = i;
				if (l < a.length && key(a[l]) < key(a[m])) { m = l; }
				if (r < a.length && key(a[r]) < key(a[m])) { m = r; }
				if (m === i) { return; }
				[a[m], a[i]] = [a[i], a[m]]; i = m;
			}
		};
		return {
			push(x) { a.push(x); up(a.length - 1); },
			pop() { const top = a[0]; const last = a.pop(); if (a.length) { a[0] = last; down(0); } return top; },
			get size() { return a.length; }
		};
	}

	// Rozdziela need sztuk jednostki u między wioski: zawsze do najmniej obciążonej
	// (obciążenie budynku, w którym u się rekrutuje). Porcje małe, więc wynik jest równy.
	function spread(villages, u, need) {
		if (need <= 0) { return 0; }
		const b = BUILDING[u];
		const unitCost = BUILD[u];
		const holders = villages.filter(v => v.cap[u] > v.send[u]);
		if (!holders.length) { return 0; }
		const chunk = Math.max(1, Math.floor(need / (holders.length * 16)));
		const heap = makeHeap(v => v.load[b]);
		holders.forEach(v => heap.push(v));
		let placed = 0;
		while (placed < need && heap.size) {
			const v = heap.pop();
			const n = Math.min(chunk, need - placed, v.cap[u] - v.send[u]);
			v.send[u] += n; v.load[b] += n * unitCost; placed += n;
			if (v.cap[u] > v.send[u]) { heap.push(v); }
		}
		return placed;
	}

	// Wyrównanie po rozdziale: szuka ścieżki przeniesień od najbardziej obciążonej wioski do wioski
	// wyraźnie lżejszej, także przez pośredników (np. miecze A→B, a piki B→C), i przesuwa jednostki,
	// dopóki zmniejsza to największe obciążenie. Działa osobno dla koszar i stajni.
	function rebalance(villages) {
		const buckets = [['b', ['spear', 'sword', 'archer', 'axe']], ['s', ['heavy', 'light']]];
		const unitCost = u => BUILD[u];
		for (const [b, units] of buckets) {
			const step = Math.max(...units.map(unitCost));
			for (let iter = 0; iter < 20000; iter++) {
				let max = null;
				for (const v of villages) { if (!max || v.load[b] > max.load[b]) { max = v; } }
				if (!max) { break; }
				// BFS: wioska → jednostka, którą wysyła → wioska z zapasem tej jednostki
				const prev = new Map([[max, null]]);
				const usedUnit = new Set();
				const queue = [max];
				let found = null;
				while (queue.length && !found) {
					const v = queue.shift();
					for (const u of units) {
						if (usedUnit.has(u) || !(v.send[u] > 0)) { continue; }
						usedUnit.add(u);
						for (const x of villages) {
							if (prev.has(x) || !(x.cap[u] > x.send[u])) { continue; }
							prev.set(x, { from: v, u });
							if (x.load[b] + 2 * step <= max.load[b]) { found = x; break; }
							queue.push(x);
						}
						if (found) { break; }
					}
				}
				if (!found) { break; }
				// Ścieżka od celu wstecz; ilość w czasie (lub deffie) ograniczona przez każdy odcinek
				const path = [];
				for (let x = found; prev.get(x); x = prev.get(x).from) { path.unshift({ to: x, ...prev.get(x) }); }
				let amount = (max.load[b] - found.load[b]) / 2;
				for (const h of path) {
					amount = Math.min(amount, h.from.send[h.u] * unitCost(h.u), (h.to.cap[h.u] - h.to.send[h.u]) * unitCost(h.u));
				}
				let moved = false;
				for (const h of path) {
					const n = Math.min(Math.max(1, Math.floor(amount / unitCost(h.u))), h.from.send[h.u], h.to.cap[h.u] - h.to.send[h.u]);
					if (n < 1) { break; }
					h.from.send[h.u] -= n; h.from.load[b] -= n * unitCost(h.u);
					h.to.send[h.u] += n; h.to.load[b] += n * unitCost(h.u);
					moved = true;
				}
				if (!moved) { break; }
			}
		}
	}

	// „Najmniej paczek z wioski”: wioska z planu, która po rozdziale wysyłałaby mniej niż minSend, dostaje
	// brakującą część od wiosek, które wysyłają więcej. Najpierw ta sama jednostka (sumy partii bez zmian),
	// potem inna jednostka z planu o tej samej wartości. Nikt nie spada przy tym poniżej minSend.
	function fillMin(villages, w, minSend, inPlan) {
		const d = v => deffOf(v.send, w);
		const shift = (v, u, n) => { v.send[u] += n; v.load[BUILDING[u]] += n * BUILD[u]; };
		const units = DEF.filter(u => w[u] > 0).sort((a, b) => w[b] - w[a]);
		const maxW = Math.max(1, ...units.map(u => w[u]));
		for (const v of villages) {
			if (d(v) >= minSend) { continue; }
			const donors = villages.filter(x => x !== v && d(x) > minSend).sort((a, b) => d(b) - d(a));
			for (const x of donors) {
				for (const u of units) {
					const lack = minSend - d(v);
					if (lack <= 0) { break; }
					const n = Math.min(Math.ceil(lack / w[u]), x.send[u], v.cap[u] - v.send[u], Math.floor((d(x) - minSend) / w[u]));
					if (n > 0) { shift(x, u, -n); shift(v, u, n); }
				}
				if (d(v) >= minSend) { break; }
			}
			if (d(v) >= minSend) { continue; }
			// Zamiana: v dokłada jednostkę u, inne wioski oddają dokładnie tyle samo deffa w innych jednostkach
			for (const u of units.filter(x => inPlan[x] && v.cap[x] > v.send[x])) {
				const lack = minSend - d(v);
				if (lack <= 0) { break; }
				const room = v.cap[u] - v.send[u], least = Math.min(Math.ceil(lack / w[u]), room);   // gdy jednej jednostki nie starcza, resztę dołoży następna
				for (let n = least; n <= Math.min(least + maxW, room); n++) {
					let rest = n * w[u];
					const taken = [];
					for (const x of donors) {
						let spare = d(x) - minSend;
						for (const q of units) {
							const t = Math.min(x.send[q], Math.floor(Math.min(rest, spare) / w[q]));
							if (t > 0) { taken.push([x, q, t]); rest -= t * w[q]; spare -= t * w[q]; }
						}
						if (!rest) { break; }
					}
					if (rest) { continue; }
					taken.forEach(([x, q, t]) => shift(x, q, -t));
					shift(v, u, n);
					break;
				}
			}
		}
	}

	// Partia, która dałaby mniej niż 5% deffa planu (np. 39 mieczy z 2 wiosek), to osobna runda
	// wysyłania dla garstki wojsk. Jej deff przejmują pozostałe jednostki – tylko gdy da się go
	// zastąpić dokładnie; partie nadal idą osobno według prędkości.
	const SMALL_GROUP = 0.05;
	function dropSmallGroups(target, w, sumCap) {
		const deffOfUnits = units => units.reduce((a, u) => a + target[u] * (w[u] || 0), 0);
		for (let pass = 0; pass < SPEED_GROUPS.length; pass++) {
			const total = deffOfUnits(DEF);
			const small = SPEED_GROUPS.map(g => g.filter(u => DEF.includes(u)))
				.map(g => ({ g, d: deffOfUnits(g) }))
				.filter(x => x.d > 0 && x.d < total * SMALL_GROUP)
				.sort((a, b) => a.d - b.d)[0];
			if (!small) { return; }
			const others = DEF.filter(u => !small.g.includes(u) && w[u] > 0 && target[u] > 0);
			const spare = others.map(u => (sumCap(u) - target[u]) * w[u]);
			if (spare.reduce((a, b) => a + b, 0) < small.d) { return; }
			const next = { ...target };
			small.g.forEach(u => { next[u] = 0; });
			let rest = small.d;
			const add = apportion(small.d, spare);
			others.forEach((u, i) => { const n = Math.min(sumCap(u) - next[u], Math.floor(add[i] / w[u])); next[u] += n; rest -= n * w[u]; });
			for (const u of [...others].sort((a, b) => w[a] - w[b])) {
				const n = Math.min(sumCap(u) - next[u], Math.floor(rest / w[u]));
				if (n > 0) { next[u] += n; rest -= n * w[u]; }
			}
			if (rest !== 0) { return; } // nie da się dokładnie – zostaje jak było
			Object.assign(target, next);
		}
	}

	const STRATEGY = {
		equal: (a, b) => b.capacity - a.capacity,
		most: (a, b) => b.capacity - a.capacity,
		least: (a, b) => a.capacity - b.capacity,
		near: (a, b) => a.dist - b.dist,
		far: (a, b) => b.dist - a.dist,
		fast: (a, b) => a.slowest - b.slowest
	};

	/*
	 * o.deff = deff przeliczeniowy do wysłania (wagi o.weights, np. CK ×4), o.spy = zwiad.
	 * Skład wynika z wojsk dostępnych w wybranych wioskach. Zwraca wyłącznie plan; niczego nie wysyła.
	 */
	function makePlan(rows, o) {
		const w = o.weights;
		const used = DEF.filter(u => w[u] > 0);
		// already: jednostki z potwierdzonych partii poprzedniego planu (planowanie brakującej reszty)
		const already = o.already || zeros();
		const wantDeff = Math.max(0, o.deff - deffOf(already, w));
		const wantSpy = Math.max(0, (o.spy || 0) - already.spy);

		const all = rows.map(r => {
			const cap = capsOf(r, o);
			DEF.forEach(u => { if (!used.includes(u)) { cap[u] = 0; } });
			if (!wantSpy) { cap.spy = 0; }
			const capacity = deffOf(cap, w);
			const ts = DEF.filter(u => cap[u] > 0).map(u => r.times[u] ?? Infinity);
			return { ...r, cap, capacity, slowest: ts.length ? Math.max(...ts) : Infinity, send: zeros(), load: { b: 0, s: 0 } };
		});

		// Wybór wiosek do deffa
		const eligible = wantDeff > 0 ? all.filter(v => v.capacity > 0 && v.capacity >= (o.minSend || 0)) : [];
		eligible.sort((a, b) => (STRATEGY[o.strategy] || STRATEGY.equal)(a, b) || a.dist - b.dist || String(a.id).localeCompare(String(b.id)));
		let k = Math.min(o.limit, eligible.length);
		if (o.minSend > 0) { k = Math.min(k, Math.max(1, Math.floor(wantDeff / o.minSend))); }
		const chosen = eligible.slice(0, k);
		const sumCap = u => chosen.reduce((a, v) => a + v.cap[u], 0);

		// Ile sztuk każdej jednostki (T_u)
		const target = zeros();
		const shortage = zeros();
		{
			const capDeff = DEF.map(u => sumCap(u) * w[u]);
			const totalCap = capDeff.reduce((a, b) => a + b, 0);
			const goal = Math.min(wantDeff, totalCap);
			const share = apportion(goal, capDeff);
			let rest = goal;
			DEF.forEach((u, i) => { target[u] = w[u] ? Math.min(sumCap(u), Math.floor(share[i] / w[u])) : 0; rest -= target[u] * w[u]; });
			// Reszta z dzielenia przez przelicznik (np. CK ×4) – jednostkami o mniejszym przeliczniku
			for (const u of [...DEF].filter(x => w[x] > 0).sort((a, b) => w[a] - w[b])) {
				const n = Math.min(sumCap(u) - target[u], Math.floor(rest / w[u]));
				if (n > 0) { target[u] += n; rest -= n * w[u]; }
			}
			// Ostatnia reszta mniejsza od przelicznika (np. 1–3 przy CK ×4): zamiana kilku jednostek ×1
			// na jedną cięższą. Tylko gdy ta jednostka już jest w planie albo partie nie są rozdzielane,
			// żeby nie tworzyć osobnej partii dla 1 CK.
			for (const u of DEF.filter(x => w[x] > rest && rest > 0)) {
				if (sumCap(u) <= target[u] || (o.split && !target[u])) { continue; }
				const donor = DEF.find(d => w[d] === 1 && target[d] >= w[u] - rest);
				if (!donor) { continue; }
				target[donor] -= w[u] - rest; target[u] += 1; rest = 0;
			}
			if (o.split) { dropSmallGroups(target, w, sumCap); }
		}

		// Rozdział: najpierw jednostki najrzadsze (najbardziej ograniczone), potem reszta.
		const holders = u => chosen.filter(v => v.cap[u] > 0).length;
		const order = DEF.filter(u => target[u] > 0)
			.sort((a, b) => holders(a) - holders(b) || target[b] / sumCap(b) - target[a] / sumCap(a));
		for (const u of order) { spread(chosen, u, target[u]); }
		rebalance(chosen);
		if (o.minSend > 0) { fillMin(chosen, w, o.minSend, target); }

		// Zwiad (osobna partia): z jak najmniejszej liczby wiosek – najpierw tych z największym zwiadem.
		if (wantSpy > 0) {
			let got = 0;
			for (const v of all.filter(x => x.cap.spy > 0).sort((a, b) => b.cap.spy - a.cap.spy)) {
				if (got >= wantSpy) { break; }
				const n = Math.min(v.cap.spy, wantSpy - got);
				v.send.spy += n; got += n;
			}
			shortage.spy = wantSpy - got;
		}

		const selected = all.filter(v => UNITS.some(u => v.send[u] > 0));
		const totals = zeros();
		selected.forEach(v => UNITS.forEach(u => { totals[u] += v.send[u]; }));
		const groups = o.split ? SPEED_GROUPS : [UNITS];
		const batches = groups.map(keys => ({ units: keys.slice(), rows: [] }));
		for (const v of selected) {
			groups.forEach((keys, gi) => {
				if (!keys.some(u => v.send[u] > 0)) { return; }
				const send = zeros();
				keys.forEach(u => { send[u] = v.send[u]; });
				batches[gi].rows.push({ id: v.id, send });
			});
		}
		for (let i = batches.length - 1; i >= 0; i--) {
			const b = batches[i];
			if (!b.rows.length) { batches.splice(i, 1); continue; }
			// o.maxRows: najwyżej tyle wiosek w jednym formularzu; większa partia idzie w równych częściach
			if (o.maxRows > 0 && b.rows.length > o.maxRows) {
				const parts = Math.ceil(b.rows.length / o.maxRows), size = Math.ceil(b.rows.length / parts);
				batches.splice(i, 1, ...Array.from({ length: parts }, (_, j) => ({ units: b.units.slice(), rows: b.rows.slice(j * size, (j + 1) * size) })));
			}
		}
		const deff = deffOf(totals, w);
		return {
			rows: selected.map(v => ({ id: v.id, name: v.name, xy: v.xy, dist: v.dist, send: v.send })),
			batches, totals, deff, wantDeff, wantSpy, shortage,
			missingDeff: Math.max(0, wantDeff - deff),
			eligible: eligible.length, chosen: chosen.length
		};
	}

	// Eksport czystej logiki do testów offline (Node); w grze ta gałąź się nie wykonuje.
	if (typeof module === 'object' && module.exports && typeof document === 'undefined') {
		module.exports = { makePlan, fillMin, capsOf, apportion, rebuildOf, deffOf, UNITS, DEF, WEIGHT, BUILD, SPEED_GROUPS, zeros };
		return;
	}

	// ======================= Część przeglądarkowa (DOM) =======================
	const NS = 'po-planner-v1';
	const VERSION = '1.6.2';
	const PREF_KEY = 'planer-obstaw.settings.v1';
	const PLAN_PREFIX = 'planer-obstaw.plan.v3:';
	const PLAN_TTL_DAYS = 14;
	// Na telefonie jeden formularz może mieć najwyżej tyle wiosek; 0 = bez limitu. Wyłączone, dopóki nie wiadomo,
	// czy duży formularz naprawdę zamyka aplikację (wtedy wpisać np. 50).
	const PHONE_BATCH = 0;
	const gd = typeof game_data === 'object' && game_data ? game_data : {};
	const PL = String(gd.locale || 'pl').indexOf('pl') === 0;
	const tx = (pl, en) => (PL ? pl : en);   // po polsku na polskich światach, na innych po angielsku
	const NAME = tx('Planer Obstaw', 'Mass Support Planner');
	const UNIT_NAMES = {
		spear: tx('Pikinier', 'Spear fighter'), sword: tx('Miecznik', 'Swordsman'), archer: tx('Łucznik', 'Archer'),
		heavy: tx('Ciężki kawalerzysta', 'Heavy cavalry'), spy: tx('Zwiadowca', 'Scout'),
		axe: tx('Topornik', 'Axeman'), light: tx('Lekki kawalerzysta', 'Light cavalry')
	};

	const fmt = n => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+$)/g, PL ? '\u00a0' : ',');
	const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	// Odmiana: 1 wioska, 2–4 wioski, 5+ wiosek (12–14 wiosek)
	const form3 = (n, one, few, many) => { const t = n % 100, u = n % 10; return n === 1 ? one : u >= 2 && u <= 4 && (t < 12 || t > 14) ? few : many; };
	const vil = n => `${fmt(n)} ${tx(form3(n, 'wioska', 'wioski', 'wiosek'), n === 1 ? 'village' : 'villages')}`;
	const packsText = n => `${fmt(n)} ${tx(form3(n, 'paczka', 'paczki', 'paczek'), n === 1 ? 'pack' : 'packs')}`;
	const ofPacks = n => `${fmt(n)} ${n === 1 ? 'paczki' : 'paczek'}`;   // „z 1 paczki”, „z 5 paczek”
	// Z zaznaczonym offem „deff” byłby nieprawdą, wtedy piszemy „wojsk”
	const hasOff = () => OFF.some(u => ON[u]?.checked || state?.plan.totals[u] > 0 || state?.before[u] > 0);
	const kind = () => (hasOff() ? tx('wojsk', 'troops') : tx('deffa', 'defense'));
	const deffText = n => `${fmt(n)} ${kind()}`;
	const spyText = n => `${fmt(n)} ${tx('zwiadu', n === 1 ? 'scout' : 'scouts')}`;
	const amount = (deff, spy) => [deff ? deffText(deff) : '', spy ? spyText(spy) : ''].filter(Boolean).join(tx(' i ', ' and '));

	const toast = text => {
		if (typeof UI === 'object' && UI && UI.ErrorMessage) { UI.ErrorMessage(text, 5000); } else { window.alert(text); }
	};

	// Skrót wykonany dwa razy tuż po sobie liczy się jako jedno kliknięcie
	const sinceStart = Date.now() - (window[NS + '_last'] || 0);
	if (sinceStart >= 0 && sinceStart < 1000) { return; }
	window[NS + '_last'] = Date.now();

	// ---------- Odczyt strony ----------
	const durationMs = text => {
		const m = String(text || '').match(/(\d+):(\d{2}):(\d{2})/);
		return m && +m[2] < 60 && +m[3] < 60 ? (+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 : null;
	};
	// Współrzędne wioski: ostatnie „x|y” w nazwie (nazwa może zawierać inne liczby z „|”).
	const coordOf = text => {
		const all = [...String(text || '').matchAll(/(\d{1,3})\s*\|\s*(\d{1,3})/g)];
		return all.length ? [+all[all.length - 1][1], +all[all.length - 1][2]] : null;
	};
	function serverNow() {
		const d = document.querySelector('#serverDate')?.textContent.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
		const t = document.querySelector('#serverTime')?.textContent.match(/(\d{1,2}):(\d{2}):(\d{2})/);
		return d && t ? new Date(+d[3], +d[2] - 1, +d[1], +t[1], +t[2], +t[3]).getTime() : null;
	}
	// Cel z pól formularza; null, gdy nie jest wybrany
	function formTarget() {
		const v = ['#inputx', '#inputy'].map(s => String(document.querySelector('#place_call_form ' + s)?.value ?? '').trim());
		return v.every(n => /^\d{1,3}$/.test(n)) ? v.map(Number) : null;
	}
	function readTable() {
		const form = document.querySelector('#place_call_form');
		const table = form?.querySelector('#village_troup_list');
		if (!table) { throw Error(tx('Otwórz Plac → Masowe wsparcie albo profil wioski, którą chcesz obstawić.', 'Open Rally point → Mass support, or the profile of the village you want to support.')); }
		const target = formTarget();
		if (!target) { throw Error(tx('Najpierw wybierz cel w grze.', 'Choose the target in the game first.')); }
		const units = UNITS.filter(u => table.querySelector(`td[data-unit="${u}"][data-count]`));
		const rows = [];
		let unread = 0;   // wiersze, z których nie da się odczytać wioski
		const lines = table.querySelectorAll('tr.call-village');
		let fits = true;   // czy czasy w tabeli dotyczą tego celu (na telefonie cel można wpisać z palca)
		for (const tr of lines) {
			const id = tr.id.match(/^call_village_(\d+)$/)?.[1];
			const cell = tr.querySelector('td');
			const name = (cell?.querySelector('a') || cell)?.textContent.trim().replace(/\s+/g, ' ') || '';
			const xy = coordOf(name);
			if (!id || !xy) { unread++; continue; }
			if (xy[0] === target[0] && xy[1] === target[1]) { continue; }
			const dist = Math.hypot(xy[0] - target[0], xy[1] - target[1]);
			const shown = tr.children[1] && !tr.children[1].hasAttribute('data-unit') ? tr.children[1].textContent.trim() : '';
			const margin = /[.,]/.test(shown) ? 0.06 : 0.6;   // gra zaokrągla odległość
			if (/^\d+([.,]\d+)?$/.test(shown) && Math.abs(parseFloat(shown.replace(',', '.')) - dist) > margin) { fits = false; }
			const counts = zeros(), times = {};
			for (const u of units) {
				const td = tr.querySelector(`td[data-unit="${u}"][data-count]`);
				counts[u] = Math.max(0, parseInt(td?.dataset.count, 10) || 0);
				times[u] = durationMs(td?.title || td?.dataset.title);   // gra przenosi podpowiedź z „title” do „data-title”
			}
			rows.push({ id, name, xy, dist, counts, times });
		}
		if (!fits) { rows.forEach(r => { r.times = {}; }); }
		return { form, table, target, key: target.join('|'), rows, units, lines: lines.length, fits, unread };
	}

	// Aktywna grupa: na komputerze pogrubiona pozycja menu, na telefonie lista rozwijana
	function readGroup() {
		const clean = t => t.trim().replace(/^[>[\s]+|[<\]\s]+$/g, '');
		const strong = document.querySelector('strong.group-menu-item');
		if (strong) { return { name: clean(strong.textContent), all: strong.dataset.groupId === '0' }; }
		const select = [...document.querySelectorAll('.vis_item select')].find(s => !s.closest('#place_call_form, #command_target, #' + NS));
		const opt = select?.selectedOptions[0];
		return opt ? { name: clean(opt.textContent), all: /(^|group=)0(&|$)/.test(opt.value) } : { name: '', all: false };
	}
	const pageSizeInput = () => document.querySelector('#change_pagesize input[name="page_size"]');
	const emptyHidden = () => !!document.querySelector('#toggle_active')?.checked;
	// Czy na stronie widać wszystkie wioski grupy: 'yes', 'no' (na pewno brakuje) albo 'maybe' (strona jest pełna)
	function completeness(m, group) {
		if (document.querySelector('#content_value a.paged-nav-item')) { return 'no'; }
		const own = Number(gd.player?.villages) || 0;
		const size = Number(pageSizeInput()?.value) || 0;
		if (own && m.lines >= own - 1) { return 'yes'; }
		if (group.all && own && !emptyHidden()) { return 'no'; }
		return size && m.lines >= size ? 'maybe' : 'yes';
	}

	// Profil wioski → masowe wsparcie z tym celem (jedno przejście strony, nic nie wysyła).
	function supportUrl() {
		const url = new URL(location.href);
		const p = url.searchParams;
		if (url.pathname !== '/game.php' || p.get('screen') !== 'info_village') { return null; }
		const target = p.get('id');
		const own = String(gd.village?.id || p.get('village') || '');
		if (!/^[1-9]\d*$/.test(target || '') || !/^[1-9]\d*$/.test(own)) { return null; }
		const q = new URLSearchParams({ village: own, screen: 'place', mode: 'call', target });
		if (p.get('t')) { q.set('t', p.get('t')); } // zastępstwo konta
		return `${url.origin}/game.php?${q}`;
	}
	if (!document.querySelector('#place_call_form #village_troup_list')) {
		const dest = supportUrl();
		if (dest) { location.assign(dest); return; }
	}

	// Skrót przy otwartym oknie = „Następny krok”
	const open = document.getElementById(NS);
	if (open) { if (typeof open.poShortcut === 'function') { open.poShortcut(); } return; }

	let model;
	try { model = readTable(); } catch (e) { toast(NAME + ': ' + e.message); return; }

	// Napisy przycisków gry bierzemy ze strony, żeby w podpowiedziach były takie same
	const SEND = document.querySelector('#place_call_form_submit')?.value?.trim() || tx('Wysyłanie wsparcia', 'Send Support');
	const icon = u => {
		const src = model.table.querySelector(`img[src*="unit_${u}."], img[src*="unit_${u}@"]`)?.src || `${window.image_base || '/graphic/'}unit/unit_${u}.png`;
		return `<img src="${esc(src)}" title="${UNIT_NAMES[u]}" alt="${UNIT_NAMES[u]}" width="18" height="18">`;
	};

	// ---------- Zapis w przeglądarce ----------
	const scope = gd.world && gd.player?.id
		? `${gd.world}:${gd.player.id}` + (String(gd.player.sitter || '0') === '0' ? '' : `:sitter:${gd.player.sitter}`)
		: null;
	const prefKey = scope ? `${PREF_KEY}:${scope}` : PREF_KEY;
	const planKey = () => (scope ? `${PLAN_PREFIX}${scope}:${model.key}` : null);
	const readJson = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } };
	// Plany starsze niż 14 dni są usuwane, żeby nie zapychać pamięci przeglądarki.
	(function cleanupOldPlans() {
		try {
			const limit = Date.now() - PLAN_TTL_DAYS * 864e5;
			for (let i = localStorage.length - 1; i >= 0; i--) {
				const k = localStorage.key(i);
				if (!k || !k.startsWith(PLAN_PREFIX)) { continue; }
				const v = readJson(k);
				if (!v || !(v.updated > limit)) { localStorage.removeItem(k); }
			}
		} catch (_) { /* brak dostępu do pamięci – pomijamy */ }
	})();

	// ---------- Stan ----------
	// state: { schema:3, target, created, updated, opts (zamówienie i ustawienia), before (wysłane wcześniejszymi planami),
	//   plan:{batches:[{units,rows:[[id, liczby w kolejności UNITS]]}], totals, deff, wantDeff, wantSpy, shortage, stats},
	//   done:[nr partii], got:{nr: ile naprawdę wyszło, gdy nie cała}, pending:{batch, at, snap:{id:[stany przy wpisie]}, group, submitted: kiedy gracz kliknął wysyłanie, refused: [współrzędne wiosek, którym gra odmówiła], why} | null }
	let state = null;
	let storedRaw = null;
	let filledHere = false;   // partia wpisana na tej stronie, jeszcze niewysłana
	let guardOff = {};        // „Wyślę mimo to”: liczby z formularza, na które gracz się zgodził
	let submitted = false;    // gracz kliknął już wysyłanie na tej stronie
	let stale = false;        // plan zmienił się w innej karcie: ta strona pokazuje stare wojska, trzeba ją odświeżyć

	const isCount = n => Number.isSafeInteger(n) && n >= 0;
	const isUnits = o => o && typeof o === 'object' && UNITS.every(u => isCount(o[u]));
	// Uszkodzony albo niepełny zapis traktujemy jak brak planu
	function validState(s) {
		if (!s || s.schema !== 3 || s.target !== model.key) { return null; }
		const p = s.plan, o = s.opts;
		// Plany sprzed 1.6.0 nie znają toporników i LK: brakujące liczby to zera
		const full = t => (t && typeof t === 'object' ? { ...zeros(), ...t } : t);
		if (p && o && Array.isArray(p.batches)) {
			p.totals = full(p.totals); p.shortage = full(p.shortage); s.before = full(s.before);
			for (const b of p.batches) { if (Array.isArray(b?.rows)) { b.rows = b.rows.map(r => (Array.isArray(r) && r.length === 6 ? [...r, 0, 0] : r)); } }
			for (const i of Object.keys(s.got || {})) { s.got[i] = full(s.got[i]); }
			if (o.weights && typeof o.weights === 'object') { o.weights = { ...WEIGHT, ...o.weights }; }
		}
		if (!p || !o || !Array.isArray(p.batches) || !p.batches.length || !Array.isArray(s.done)) { return null; }
		const okBatch = b => b && Array.isArray(b.units) && b.units.every(u => UNITS.includes(u)) && Array.isArray(b.rows) && b.rows.length &&
			b.rows.every(r => Array.isArray(r) && r.length === UNITS.length + 1 && /^\d+$/.test(String(r[0])) && r.slice(1).every(isCount));
		if (!p.batches.every(okBatch) || !isUnits(p.totals) || !isUnits(p.shortage)) { return null; }
		if (![p.deff, p.wantDeff, p.wantSpy, o.deff, o.spy, o.packSize].every(isCount) || !o.packSize) { return null; }
		if (!o.weights || !o.reserve || !o.enabled) { return null; }
		s.done = [...new Set(s.done)].filter(i => p.batches[i]);
		const got = {};
		for (const i of s.done) { if (isUnits(s.got?.[i])) { got[i] = s.got[i]; } }
		s.got = got;
		if (!(s.pending && p.batches[s.pending.batch] && !s.done.includes(s.pending.batch))) { s.pending = null; }
		if (!isUnits(s.before)) {
			// Plan z wersji 1.4.0: „brakująca reszta” nie pamiętała, ile już wyszło – odtwarzamy to z zamówienia
			s.before = zeros();
			const u = DEF.find(x => o.weights[x] === 1) || DEF.find(x => o.weights[x] > 0) || 'spear';
			s.before[u] = Math.max(0, Math.round((o.deff - p.wantDeff) / (o.weights[u] || 1)));
			s.before.spy = Math.max(0, o.spy - p.wantSpy);
		}
		return s;
	}
	// Gdy jakaś wioska ma za mało wojsk, gra wysyła resztę, wypisuje tę wioskę na czerwono i SAMA zmienia na nią cel.
	// Zapisujemy odmowę w planie właściwego celu; zwraca ten cel, jeśli gra otworzyła inny.
	const refusals = () => [...document.querySelectorAll('#content_value ul.error li')].map(li => li.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean);
	function readRefusal() {
		const list = refusals(), last = readMine();
		// po „Wróć do celu” sprawdzamy, czy gra naprawdę otworzyła właściwy cel
		if (last?.back && Date.now() - last.back < 12e4) {
			writeMine({ ...last, back: 0 });
			if (last.target !== model.key) { return /^\d{1,3}\|\d{1,3}$/.test(last.target) ? { ...last, id: null } : null; }
		}
		if (!list.length || !last || !/^\d{1,3}\|\d{1,3}$/.test(last.target) || !(Date.now() - last.at < 6e5)) { return null; }
		const key = `${PLAN_PREFIX}${scope}:${last.target}`, plan = readJson(key);
		if (plan?.pending?.submitted && !plan.pending.why) {
			const who = list.map(t => coordOf(t)?.join('|'));
			if (who.every(Boolean)) { plan.pending.refused = who; }   // inny błąd (bez wioski) nie mówi, kto wysłał
			plan.pending.why = list.slice(0, 10).join('; ') + (list.length > 10 ? '…' : '');
			try { localStorage.setItem(key, JSON.stringify(plan)); } catch (_) { /* bez zapisu okno zapyta gracza */ }
		}
		return last.target === model.key ? null : last;
	}
	let wrongTarget = null;   // właściwy cel, gdy po odmowie gra przełączyła stronę na inny
	function loadState() {
		state = null; storedRaw = null; filledHere = false; guardOff = {}; submitted = false;
		try { if (planKey()) { storedRaw = localStorage.getItem(planKey()); state = validState(JSON.parse(storedRaw || 'null')); } } catch (_) { state = null; }
	}
	const OTHER_TAB = tx('Ta strona jest nieaktualna: plan albo wojska zmieniły się po jej otwarciu. Odśwież ją i uruchom skrypt ponownie.', 'This page is out of date: the plan or the troops have changed since you opened it. Refresh it and run the script again.');
	// Każde wysłanie zostawia ślad dla innych kart: te same wojska mogły właśnie wyjść do innego celu
	const sentKey = scope ? `planer-obstaw.sent.v1:${scope}` : null;
	const mineKey = scope ? `planer-obstaw.mine.v1:${scope}` : null;   // co wysłała ta karta (sessionStorage)
	const readMine = () => { try { return JSON.parse(sessionStorage.getItem(mineKey) || 'null'); } catch (_) { return null; } };
	const writeMine = x => { try { sessionStorage.setItem(mineKey, JSON.stringify(x)); } catch (_) { /* pełna pamięć */ } };
	function noteSent() {
		const at = Date.now();
		// numer celu z adresu jest pewny tylko wtedy, gdy tabela gry dotyczy celu z formularza
		writeMine({ at, target: state.target, id: model.fits ? new URLSearchParams(location.search).get('target') : null });
		try { localStorage.setItem(sentKey, JSON.stringify({ at })); } catch (_) { /* pełna pamięć */ }
	}
	// Wojska wyszły z innej karty już po otwarciu tej strony
	const sentElsewhere = () => { const x = readJson(sentKey); return !!x && x.at > performance.timeOrigin && x.at !== readMine()?.at; };
	const sameStored = () => { try { return localStorage.getItem(planKey()) === storedRaw; } catch (_) { return false; } };
	function saveState(next) {
		if (!planKey()) { throw Error(tx('Nie rozpoznałem świata albo konta, więc nie zapiszę planu.', 'The world or the account was not recognised, so the plan cannot be saved.')); }
		if (!sameStored()) { throw Error(OTHER_TAB); }
		const raw = next ? JSON.stringify({ ...next, updated: Date.now() }) : null;
		try {
			if (raw) { localStorage.setItem(planKey(), raw); } else { localStorage.removeItem(planKey()); }
		} catch (_) {
			throw Error(tx('Brak miejsca w pamięci przeglądarki, więc nie zapisałem planu.', 'No space left in the browser storage, so the plan was not saved.'));
		}
		storedRaw = raw;
		state = next ? JSON.parse(raw) : null;
	}
	const packRow = r => [r.id, ...UNITS.map(u => r.send[u])];
	const unpackRow = a => ({ id: String(a[0]), send: Object.fromEntries(UNITS.map((u, i) => [u, a[i + 1] || 0])) });
	const batchRows = b => b.rows.map(unpackRow);
	const add = (t, s) => { UNITS.forEach(u => { t[u] += s[u] || 0; }); return t; };
	const batchSum = b => batchRows(b).reduce((t, r) => add(t, r.send), zeros());
	// Wszystko, co już wyszło do tego celu: wcześniejsze plany + potwierdzone partie tego planu
	const sentAll = () => (state ? state.done.reduce((t, i) => add(t, state.got[i] || batchSum(state.plan.batches[i])), { ...state.before }) : zeros());
	const anyUnits = t => UNITS.some(u => t[u] > 0);
	const nextOpen = () => (state ? state.plan.batches.findIndex((_, i) => !state.done.includes(i)) : -1);
	const missing = () => {
		const sent = sentAll(), o = state.opts;
		// reszta mniejsza niż jedna sztuka najlżejszej zaznaczonej jednostki to nie brak
		const lack = Math.max(0, o.deff - deffOf(sent, o.weights)), unit = Math.min(...DEF.filter(u => o.enabled[u] && o.weights[u] > 0).map(u => o.weights[u]));
		return { deff: lack < unit ? 0 : lack, spy: Math.max(0, o.spy - sent.spy) };
	};

	// ---------- Okno ----------
	const DEFAULTS = {
		inputMode: 'packs', packs: '100', packSize: '100', spyPer: '2', deff: '3000', spy: '60',
		limit: '500', minPacks: '1', maxPct: '100', strategy: 'equal', split: true
	};
	const DEFAULT_ON = { spear: true, sword: false, archer: true, heavy: true, spy: true, axe: false, light: false };   // miecznik idzie najwolniej, off wybiera sam gracz
	const units = model.units, defUnits = units.filter(u => u !== 'spy');
	const num = (k, label, cls) => `<input type="text" inputmode="numeric" maxlength="9" autocomplete="off" class="n ${cls || ''}" data-f="${k}" aria-label="${label}">`;
	const radio = (name, value, text) => `<label><input type="radio" name="${NS}_${name}" value="${value}"> <b>${text}</b></label>`;
	const when = (k, name) => `<span class="nw"><b>${name}</b> <input type="date" class="date" data-f="${k}D" aria-label="${name}: ${tx('data', 'date')}"> ` +
		`<input type="text" inputmode="numeric" maxlength="2" autocomplete="off" class="time" data-f="${k}H" aria-label="${name}: ${tx('godzina', 'hour')}" placeholder="–"><b>:</b>` +
		`<input type="text" inputmode="numeric" maxlength="2" autocomplete="off" class="time" data-f="${k}M" aria-label="${name}: ${tx('minuty', 'minutes')}" placeholder="–"></span>`;
	const cells = (list, draw) => list.map(u => `<td class="c">${draw(u)}</td>`).join('');
	const link = (act, text) => `<a href="#" role="button" data-act="${act}">${text}</a>`;
	const btn = (act, text, cls) => `<input type="button" class="btn ${cls || ''}" data-act="${act}" value="${esc(text)}">`;

	const panel = document.createElement('div');
	panel.id = NS;
	panel.className = 'vis vis_item';
	panel.innerHTML = `<style>
		#${NS}{margin:0 0 10px;padding:8px;line-height:18px;text-align:left;box-sizing:border-box;max-width:100%}
		#${NS} [hidden]{display:none!important}
		#${NS} label{display:inline;float:none;margin:0;font-weight:normal;cursor:pointer}
		#${NS} input,#${NS} img,#${NS} select{vertical-align:middle}
		#${NS} input[type=radio],#${NS} input[type=checkbox]{margin:0 3px 0 0}
		#${NS} table{width:100%;margin:0 0 6px}
		#${NS} .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 16px;margin-bottom:6px}
		#${NS} .head h3{margin:0}
		#${NS} .head h3 a{font-size:11px;font-weight:normal;margin-left:10px;white-space:nowrap}
		#${NS} .name{width:125px}
		#${NS} .u{table-layout:fixed}
		#${NS} .c{text-align:center;padding-left:0;padding-right:0}
		#${NS} .tile{display:inline-block;position:relative;box-sizing:border-box;min-width:34px;padding:3px 7px;border:1px solid #c1a264;border-radius:3px;background:#fff5da;text-align:center}
		#${NS} .tile input{position:absolute;opacity:0;width:0;height:0;margin:0}
		#${NS} .tile img{opacity:.35}
		#${NS} .tile.on{background:#c4f0a8;border-color:#4a8a1e}
		#${NS} .tile.on img{opacity:1}
		#${NS} .tile:focus-within{box-shadow:0 0 0 1px #2b1600}
		#${NS} .n,#${NS} .time{box-sizing:border-box;text-align:center;width:52px}
		#${NS} .n.s{width:36px}
		#${NS} .n.w{width:70px}
		#${NS} .time{width:28px;margin:0 2px}
		#${NS} .date{box-sizing:border-box;width:112px}
		#${NS} .l{line-height:27px}
		#${NS} .top{vertical-align:top}
		#${NS} .nw{white-space:nowrap}
		#${NS} [data-k=info]>span+span{margin-left:10px}
		#${NS} .gap{margin-right:14px;white-space:nowrap}
		#${NS} .bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:30px;margin-bottom:6px}
		#${NS} .bar>span{flex:1 1 200px}
		#${NS} .btn{margin:0;flex:none}
		#${NS} .big{font-size:14px;padding:4px 12px}
		#${NS} .res td{padding:4px}
		#${NS} .res b{font-size:16px;margin-right:6px}
		#${NS} .g{color:#7a6a4a}
		#${NS} .warn{color:#b00000}
		#${NS} .more{margin:2px 4px 8px}
		#${NS} .links a{margin-right:16px;font-weight:normal}
		#${NS} .scroll{max-width:100%;max-height:400px;overflow:auto;margin-top:6px}
		#${NS} textarea{box-sizing:border-box;width:100%;margin-top:6px}
		@media (max-width:640px){
			#${NS}{font-size:14px;line-height:21px;max-width:min(100%,calc(100vw - 12px))}
			#${NS} .bt td a{display:inline-block;padding:9px 6px;margin:-9px -6px}
			#${NS} table{font-size:14px}
			#${NS} .head{display:block}
			#${NS} .head h3{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;margin-bottom:4px}
			#${NS} .head h3 a{font-size:13px;margin:0;padding:8px 0}
			#${NS} [data-k=info]>span{display:block;margin:0!important;white-space:normal}
			#${NS} .n,#${NS} .time,#${NS} .date,#${NS} select{font-size:16px;height:38px;padding:2px}
			#${NS} .n{width:54px}
			#${NS} .n.w{width:96px}
			#${NS} .n.s,#${NS} .time{width:40px}
			#${NS} .date{width:130px;font-size:14px}
			#${NS} select{max-width:100%}
			#${NS} input[type=radio],#${NS} input[type=checkbox]{width:20px;height:20px}
			#${NS} .l{line-height:44px}
			#${NS} .l>div{padding-left:28px}
			#${NS} .l>div>label:first-child{margin-left:-28px}
			#${NS} .l>div>label input[type=radio]{margin-right:8px}
			#${NS} .set tr{display:block}
			#${NS} .set td{display:block;width:auto}
			#${NS} .set .name{font-weight:bold;line-height:21px}
			#${NS} .u tr{display:grid;grid-template-columns:repeat(${units.length},minmax(0,1fr));gap:0 4px}
			#${NS} .u .name{grid-column:1/-1;width:auto;font-weight:bold}
			#${NS} .u .tile{display:block;padding:9px 0}
			#${NS} .u .tile img{width:24px;height:24px}
			#${NS} .u .n{width:100%;padding:2px 0}
			#${NS} [data-have]{font-size:10px;letter-spacing:-.3px;white-space:nowrap}
			#${NS} .btn{font-size:14px;line-height:20px;padding:9px 12px;white-space:normal;box-sizing:border-box;max-width:100%}
			#${NS} .bar{gap:8px}
			#${NS} .bar>span{flex:1 1 100%}
			#${NS} .main,#${NS} .big{width:100%;font-size:16px;padding:11px 12px}
			#${NS}.ready{display:flex;flex-direction:column}
			#${NS}.ready [data-k=body]{order:1;margin-top:10px}
			#${NS}.ready .main{width:auto;font-size:14px;padding:9px 12px}
			#${NS} .more a,#${NS} .links a{display:inline-block;padding:8px 0;font-size:14px}
			#${NS} .bt tr{display:grid;grid-template-columns:26px 1fr auto;border:1px solid #d3bd8a;border-radius:3px;background:#fff5da;padding:4px;margin-bottom:6px}
			#${NS} .bt td{background:none;border:0}
			#${NS} .bt tr:first-child{display:none}
			#${NS} .bt td:nth-child(2){grid-column:2/4}
			#${NS} .bt td:nth-child(3){grid-column:2}
			#${NS} .bt td:nth-child(4){grid-column:2/4;grid-row:3}
			#${NS} .bt td:nth-child(5){grid-column:3;grid-row:2;text-align:right}
		}</style>
		<div class="head"><h3><span>${NAME} <small>v${VERSION}</small></span><a href="#" role="button" data-act="toggle"></a></h3><span data-k="info"></span></div>
		<div data-k="notice"></div>
		<div data-k="body">
		<div data-k="settings">
			<table class="vis u">
				<tr><td class="name">${tx('Wysyłaj', 'Send')}</td>${cells(units, u => `<label class="tile" title="${UNIT_NAMES[u]}"><input type="checkbox" data-on="${u}" aria-label="${tx('Wysyłaj', 'Send')}: ${UNIT_NAMES[u]}">${icon(u)}</label>`)}</tr>
				<tr><td class="name">${tx('Do wysłania', 'Available')}</td>${cells(units, u => `<span data-have="${u}"></span>`)}</tr>
				<tr><td class="name">${tx('Zostaw w wiosce', 'Keep in village')}</td>${cells(units, u => num('keep_' + u, `${tx('Zostaw w wiosce', 'Keep in village')}: ${UNIT_NAMES[u]}`))}</tr>
			</table>
			<table class="vis set">
				<tr><td class="name l top">${tx('Obstawa', 'Support')}</td><td class="l">
					<div>${radio('mode', 'packs', tx('Paczki', 'Packs'))} <span class="nw">${num('packs', tx('Ile paczek', 'Number of packs'))} ${tx('po', 'of')} ${num('packSize', tx('Jednostek w paczce', 'Units in a pack'))} ${tx('jednostek,', 'units,')}</span>
						<span class="nw">${tx('zwiad', 'scouts')} ${num('spyPer', tx('Zwiad na paczkę', 'Scouts per pack'), 's')} ${tx('na paczkę', 'per pack')}</span> ${btn('max_packs', tx('Maks.', 'Max'))}</div>
					<div>${radio('mode', 'units', tx('Jednostki', 'Units'))} <span class="nw">${num('deff', tx('Ile wojsk', 'How many troops'), 'w')} <span data-k="kind"></span>,</span>
						<span class="nw">${tx('zwiad', 'scouts')} ${num('spy', tx('Ile zwiadu', 'How many scouts'))}</span> ${btn('max_units', tx('Maks.', 'Max'))}</div></td></tr>
				<tr><td class="name l top">${tx('Dotarcie', 'Arrival')}</td><td class="l">
					<div>${radio('arr', 'any', tx('Dowolnie', 'Any time'))}</div>
					<div>${radio('arr', 'window', '')}${when('after', tx('Od', 'From'))} &nbsp;${when('before', tx('do', 'to'))}</div></td></tr>
			</table>
			<div class="more">${link('more', '')}</div>
			<div data-k="more" hidden>
				<table class="vis set">
					<tr><td class="name l">${tx('Które wioski', 'Which villages')}</td><td class="l"><select data-f="strategy" aria-label="${tx('Które wioski', 'Which villages')}">${[
						['equal', tx('Najwięcej wojsk', 'Most troops')], ['near', tx('Najbliższe', 'Nearest')], ['far', tx('Najdalsze', 'Farthest')],
						['fast', tx('Najszybsze', 'Fastest')], ['least', tx('Najmniej wojsk', 'Fewest troops')]].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
						${tx('najwyżej', 'at most')} <span class="nw">${num('limit', tx('Najwyżej wiosek', 'At most villages'))} ${tx('wiosek', 'villages')}</span></td></tr>
					<tr><td class="name l">${tx('Z jednej wioski', 'From one village')}</td><td class="l"><span class="nw">${tx('najmniej', 'at least')} ${num('minPacks', tx('Najmniej paczek z wioski', 'At least packs from a village'), 's')} ${tx('paczek,', 'packs,')}</span>
						<span class="nw">${tx('najwyżej', 'at most')} ${num('maxPct', tx('Najwyżej procent wojsk z wioski', 'At most percent of troops from a village'), 's')} ${tx('% wojsk', '% of troops')}</span></td></tr>
					<tr><td class="name l">${tx('Liczy się jako', 'Counts as')}</td><td class="l">${defUnits.map(u => `<span class="gap">${icon(u)} ${num('w_' + u, `${tx('Liczy się jako', 'Counts as')}: ${UNIT_NAMES[u]}`, 's')}</span> `).join('')}</td></tr>
					<tr><td class="name l">${tx('Partie', 'Batches')}</td><td class="l"><label><input type="checkbox" data-f="split"> ${tx('każda prędkość wojsk osobno', 'separate batch for each troop speed')}</label></td></tr>
				</table>
				<div class="more">${link('defaults', tx('Przywróć domyślne', 'Restore defaults'))}</div>
			</div>
		</div>
		<div class="bar planbar">${btn('plan', tx('Opracuj plan', 'Make plan'), 'main')}<span data-k="summary"></span></div>
		</div>
		<div data-k="msg" aria-live="polite"></div>
		<div data-k="out"></div>`;
	const $k = k => panel.querySelector(`[data-k="${k}"]`);
	const F = {};
	panel.querySelectorAll('[data-f]').forEach(i => { F[i.dataset.f] = i; });
	const ON = {};
	panel.querySelectorAll('[data-on]').forEach(i => { ON[i.dataset.on] = i; });
	const getRadio = name => panel.querySelector(`input[name="${NS}_${name}"]:checked`)?.value;
	const setRadio = (name, value) => { panel.querySelector(`input[name="${NS}_${name}"][value="${value}"]`).checked = true; };
	const act = a => panel.querySelector(`[data-act="${a}"]`);

	const msg = (html, bad) => { $k('msg').innerHTML = html ? `<div class="bar"><span class="${bad ? 'warn' : ''}"><b>${html}</b></span></div>` : ''; showStep(true); };
	const showStep = on => { if ($k('step')) { $k('step').hidden = !on; } };   // przy pytaniu podpowiedź „co teraz” się chowa
	const fail = e => { msg(esc(e.message || String(e)), true); if (e.field) { showMoreFor(e.field); e.field.focus(); } };
	const attempt = fn => { try { fn(); } catch (e) { fail(e); } };
	// Pytanie w oknie zamiast confirm() (w aplikacji na telefon okna przeglądarki bywają blokowane)
	let answers = [];
	function ask(html, choices) {
		answers = choices.map(c => c[1]);
		showStep(false);
		$k('msg').innerHTML = `<div class="bar"><span><b>${html}</b></span></div><div class="bar">${choices.map((c, i) => btn('answer_' + i, c[0])).join('')}</div>`;
	}

	// ---------- Pola: odczyt i zapis ----------
	const TEXT_KEYS = ['packs', 'packSize', 'spyPer', 'deff', 'spy', 'limit', 'minPacks', 'maxPct'];
	const pad = n => String(n).padStart(2, '0');
	function setTime(k, ms) {
		const d = ms == null ? null : new Date(ms);
		F[k + 'D'].value = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '';
		F[k + 'H'].value = d ? pad(d.getHours()) : '';
		F[k + 'M'].value = d ? pad(d.getMinutes()) : '';
	}
	function setDefaults() {
		for (const k of TEXT_KEYS) { F[k].value = DEFAULTS[k]; }
		F.strategy.value = DEFAULTS.strategy; F.split.checked = DEFAULTS.split;
		setRadio('mode', DEFAULTS.inputMode); setRadio('arr', 'any'); setTime('after', null); setTime('before', null);
		for (const u of units) { ON[u].checked = DEFAULT_ON[u]; F['keep_' + u].value = '0'; if (u !== 'spy') { F['w_' + u].value = String(WEIGHT[u]); } }
	}
	function savePrefs() {
		const saved = {
			v: 6,
			fields: { ...Object.fromEntries(TEXT_KEYS.map(k => [k, F[k].value])), inputMode: getRadio('mode'), strategy: F.strategy.value },
			split: F.split.checked,
			units: { ...(readJson(prefKey)?.units || {}), ...Object.fromEntries(units.map(u => [u, { enabled: ON[u].checked, weight: u === 'spy' ? 0 : F['w_' + u].value, reserve: F['keep_' + u].value }])) }
		};
		try { localStorage.setItem(prefKey, JSON.stringify(saved)); } catch (_) { /* pełna pamięć: ustawienia zostają na tej stronie */ }
	}
	function loadPrefs() {
		const s = readJson(prefKey);
		if (!s || typeof s !== 'object') { return; }
		const f = { ...(s.fields || {}) };
		if ((s.v || 0) < 6) {
			// Najstarsze wersje: deff łącznie albo paczki o innej wielkości → paczki po 100, zwiad 2 na paczkę
			const size = Number(f.packSize) > 0 ? Number(f.packSize) : 100;
			const deff = f.mode === 'packs' && s.v !== 2 ? Number(f.packs) * size : Number(f.deff);
			f.packSize = String(size);
			if (deff > 0) { f.packs = String(Math.round(deff / size)); }
			if (Number(f.minSend) >= 0 && f.minSend !== '' && f.minSend != null) { f.minPacks = String(Math.round(Number(f.minSend) / size)); }
			delete f.spy; delete f.deff;
		}
		const good = v => /^\d{1,9}$/.test(String(v ?? ''));
		for (const k of TEXT_KEYS) { if (good(f[k])) { F[k].value = String(f[k]); } }
		if ([...F.strategy.options].some(x => x.value === f.strategy)) { F.strategy.value = f.strategy; }
		if (f.inputMode === 'units') { setRadio('mode', 'units'); }
		if (typeof s.split === 'boolean') { F.split.checked = s.split; }
		for (const u of units) {
			const v = s.units?.[u];
			if (!v) { continue; }
			ON[u].checked = !!v.enabled;
			if (u !== 'spy' && good(v.weight)) { F['w_' + u].value = String(v.weight); }
			if (good(v.reserve)) { F['keep_' + u].value = String(v.reserve); }
		}
	}
	// Zapisany plan przywraca ustawienia, z którymi powstał, żeby okno mówiło prawdę o tym planie
	function applyPlanOptions(o) {
		setRadio('mode', o.inputMode === 'units' ? 'units' : 'packs');
		if (o.inputMode === 'units') { F.deff.value = String(o.deff); F.spy.value = String(o.spy); } else {
			for (const k of ['packs', 'spyPer']) { if (isCount(o[k])) { F[k].value = String(o[k]); } }
		}
		for (const k of ['packSize', 'limit', 'minPacks', 'maxPct']) { if (isCount(o[k])) { F[k].value = String(o[k]); } }
		if (STRATEGY[o.strategy]) { F.strategy.value = o.strategy; }
		F.split.checked = !!o.split;
		setRadio('arr', o.after != null || o.before != null ? 'window' : 'any');
		setTime('after', o.after); setTime('before', o.before);
		for (const u of units) {
			ON[u].checked = !!o.enabled[u];
			if (isCount(o.reserve[u])) { F['keep_' + u].value = String(o.reserve[u]); }
			if (u !== 'spy' && isCount(o.weights[u])) { F['w_' + u].value = String(o.weights[u]); }
		}
	}
	const fieldError = (field, text) => Object.assign(Error(text), { field });
	function integer(k, max) {
		// odstęp, kropka i przecinek tylko między tysiącami (1 000, 1.000, 1,000); „2.5” to błąd
		const text = F[k].value.trim(), raw = text.replace(/[\s.,]/g, ''), v = Number(raw || NaN);
		if (!/^(\d+|\d{1,3}([\s.,]\d{3})+)$/.test(text) || v > max) {
			throw fieldError(F[k], `${F[k].getAttribute('aria-label')}: ${tx(`wpisz liczbę od 0 do ${fmt(max)}.`, `enter a number from 0 to ${fmt(max)}.`)}`);
		}
		return v;
	}
	// Data i godzina z trzech pól (czas serwera); wszystkie puste → null
	function readWhen(k, name) {
		const d = F[k + 'D'].value, h = F[k + 'H'].value.trim(), m = F[k + 'M'].value.trim();
		if (!d && !h && !m) { return null; }
		const p = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		if (!p) { throw fieldError(F[k + 'D'], tx(`Dotarcie „${name}”: wybierz datę.`, `Arrival “${name}”: choose a date.`)); }
		if (!/^\d{1,2}$/.test(h) || +h > 23 || !/^\d{0,2}$/.test(m) || +m > 59) { throw fieldError(F[k + 'H'], tx(`Dotarcie „${name}”: wpisz godzinę od 0:00 do 23:59.`, `Arrival “${name}”: enter a time from 0:00 to 23:59.`)); }
		return new Date(+p[1], +p[2] - 1, +p[3], +h, +m).getTime();
	}
	function readOptions() {
		const now = serverNow();
		if (now == null) { throw Error(tx('Nie widzę na stronie czasu serwera.', 'The server time is not visible on this page.')); }
		const packs = getRadio('mode') !== 'units';
		const o = { now, after: null, before: null, inputMode: packs ? 'packs' : 'units', packs: 0, spyPer: 0, weights: { ...WEIGHT }, reserve: zeros(), enabled: {} };
		if (getRadio('arr') === 'window') {
			o.after = readWhen('after', tx('Od', 'From')); o.before = readWhen('before', tx('do', 'to'));
			if (o.after == null && o.before == null) { throw fieldError(F.beforeH, tx('Wpisz, od kiedy lub do kiedy wojska mają dotrzeć, albo zaznacz „Dowolnie”.', 'Enter when the troops should arrive, or choose “Any time”.')); }
			if (o.before != null && o.after != null && o.after > o.before) { throw fieldError(F.afterH, tx('Dotarcie „Od” jest później niż „do”.', 'Arrival “From” is later than “to”.')); }
		}
		for (const u of units) {
			o.enabled[u] = ON[u].checked;
			o.reserve[u] = integer('keep_' + u, 1e6);
		}
		if (packs) {
			o.packs = integer('packs', 1e7); o.packSize = integer('packSize', 1e5); o.spyPer = integer('spyPer', 1e4);
			if (!o.packSize) { throw fieldError(F.packSize, tx('Paczka musi mieć choć 1 jednostkę.', 'A pack needs at least 1 unit.')); }
			o.deff = o.packs * o.packSize; o.spy = o.packs * o.spyPer;
		} else {
			o.packSize = Number(F.packSize.value) > 0 && isCount(Number(F.packSize.value)) ? Number(F.packSize.value) : 100;
			o.deff = integer('deff', 1e8); o.spy = integer('spy', 1e7);
		}
		if (!o.enabled.spy) { o.spy = 0; }
		if (!defUnits.some(u => o.enabled[u])) { o.deff = 0; }
		o.limit = integer('limit', 1e5); o.minPacks = integer('minPacks', 1e5); o.maxPct = integer('maxPct', 100);
		for (const u of defUnits) { o.weights[u] = integer('w_' + u, 100); }
		o.strategy = F.strategy.value; o.split = F.split.checked;
		o.minSend = o.minPacks * o.packSize;
		return o;
	}
	function checkOptions(o) {
		if (!model.rows.length) { throw Error(model.unread ? tx('Nie umiem odczytać wiosek z tej strony.', 'The villages on this page could not be read.') : tx('W tej grupie nie ma wiosek, z których można wysłać wsparcie.', 'This group has no villages that can send support.')); }
		if (!units.some(u => o.enabled[u])) { throw Error(tx('Zaznacz choć jedną jednostkę.', 'Select at least one unit.')); }
		if (!o.deff && !o.spy) { throw fieldError(o.inputMode === 'units' ? F.deff : F.packs, o.inputMode === 'units' ? tx('Wpisz, ile deffa wysłać.', 'Enter how much defense to send.') : tx('Wpisz, ile paczek wysłać.', 'Enter how many packs to send.')); }
		if (!o.limit) { throw fieldError(F.limit, tx('Liczba wiosek musi być większa od 0.', 'The number of villages must be greater than 0.')); }
		if (!o.maxPct) { throw fieldError(F.maxPct, tx('Procent wojsk musi być większy od 0.', 'The percent of troops must be greater than 0.')); }
		if (o.before != null && o.before < o.now) { throw fieldError(F.beforeH, tx('Czas dotarcia „do” już minął.', 'The arrival time “to” has already passed.')); }
		if ((o.before != null || o.after != null) && model.fits && model.rows.length && !model.rows.some(r => units.some(u => r.times[u] != null))) { throw Error(tx('Nie widzę czasu przejazdu wojsk. Zaznacz „Dowolnie” albo odśwież stronę.', 'The travel time of the troops is not visible. Choose “Any time” or refresh the page.')); }
		if ((o.before != null || o.after != null) && !model.fits) { throw Error(tx('Czasy w tabeli gry są dla innego celu. Wybierz cel jeszcze raz i odśwież stronę.', 'The times in the game table are for another target. Choose the target again and refresh the page.')); }
	}
	// Po tym poznajemy, że ustawienia zmieniły się od czasu planu
	const optionsKey = o => JSON.stringify([o.deff, o.spy, o.packSize, o.limit, o.minPacks, o.maxPct, o.strategy, !!o.split, o.after ?? null, o.before ?? null,
		units.map(u => [!!o.enabled[u], o.reserve[u] || 0, u === 'spy' ? 0 : o.weights[u]])]);

	// ---------- Ile można wysłać i czego brakuje ----------
	// want: przy podanym zamówieniu „najmniej paczek z wioski” ogranicza też liczbę wiosek, tak jak w planie
	function capacity(o, want) {
		const list = model.rows.map(r => {
			const cap = capsOf(r, o), ts = DEF.filter(u => cap[u] > 0 && o.weights[u] > 0).map(u => r.times[u] ?? Infinity);
			return { id: r.id, dist: r.dist, capacity: deffOf(cap, o.weights), slowest: Math.max(0, ...ts) };
		}).filter(v => v.capacity > 0 && v.capacity >= o.minSend).sort((a, b) => STRATEGY[o.strategy](a, b) || a.dist - b.dist);
		const k = want && o.minSend ? Math.min(o.limit, Math.max(1, Math.floor(want / o.minSend))) : o.limit;
		return list.slice(0, k).reduce((a, v) => a + v.capacity, 0);
	}
	const spyCapacity = o => model.rows.reduce((a, r) => a + capsOf(r, o).spy, 0);
	let full = 'yes';
	// Co konkretnie ogranicza wysyłkę – pierwsza rzecz, której zmiana da więcej wojsk
	function reason(o, spyOnly, want, missing) {
		const cap = spyOnly ? spyCapacity : x => capacity(x, want), base = cap(o);
		const tests = [
			[{ after: null, before: null }, base ? tx('Nie wszystkie wojska dotrą w podanym czasie.', 'Not all troops can arrive in the chosen time.') : tx('Żadna wioska nie dotrze w podanym czasie.', 'No village can arrive in the chosen time.')],
			[{ reserve: zeros() }, tx('Więcej wojsk zatrzymuje „Zostaw w wiosce”.', '“Keep in village” holds back more troops.')],
			[{ maxPct: 100 }, tx('Więcej wojsk zatrzymuje procent wojsk z wioski („Więcej ustawień”).', 'The percent of troops from a village holds back more troops (“More settings”).')],
			[{ limit: 1e6 }, tx('Więcej wiosek nie pozwala wysłać limit w „Więcej ustawień”.', 'The limit in “More settings” does not let more villages send.')],
			[{ minSend: 0 }, tx('Więcej wiosek nie wyśle przez „najmniej paczek z jednej wioski”. Zmniejsz tę liczbę w „Więcej ustawień”.', 'More villages cannot send because of “at least packs from one village”. Lower this number in “More settings”.')],
			[{ enabled: Object.fromEntries(units.map(u => [u, true])) }, tx('Więcej wojsk jest w jednostkach, które nie są zaznaczone.', 'There are more troops in units that are not selected.')]
		];
		if (full !== 'yes') { return tx('Na tej stronie nie widać wszystkich wiosek.', 'Not all villages are shown on this page.'); }
		const heavy = Math.max(...defUnits.filter(u => o.enabled[u]).map(u => o.weights[u]));
		if (missing > 0 && missing < heavy && base >= want) { return tx(`Jednostki, które liczą się jako ${heavy}, nie dzielą się równo.`, `Units that count as ${heavy} do not divide evenly.`); }
		// powód, który zatrzymuje najwięcej wojsk
		const gains = tests.map(([change, text]) => [cap({ ...o, ...change }), text]), unselected = gains.pop();
		const best = gains.sort((a, b) => b[0] - a[0])[0];
		if (best[0] > base) { return best[1]; }
		if (unselected[0] > base) { return unselected[1]; }
		// kilka ograniczeń naraz: dopiero wszystkie razem trzymają wojska
		if (cap(tests.reduce((a, t) => ({ ...a, ...t[0] }), o)) > base) { return tx('Więcej wojsk zatrzymują ustawienia.', 'The settings hold back more troops.'); }
		return base ? tx('To wszystko, co jest w tych wioskach.', 'That is all there is in these villages.') : tx('W tych wioskach nie ma takich wojsk.', 'There are no such troops in these villages.');
	}

	// ---------- Formularz gry ----------
	const rowOf = id => document.getElementById('call_village_' + id);
	const selector = id => rowOf(id)?.querySelector('.troop-request-selector');
	const inputOf = (id, u) => rowOf(id)?.querySelector('input.call-unit-box-' + u);
	const allBox = () => model.table.querySelector('#place_call_select_all');
	const boxes = () => [...model.form.querySelectorAll('input.call-unit-box')];
	const boxId = i => i.closest('tr.call-village')?.id.replace('call_village_', '');
	const boxUnit = i => i.closest('td[data-unit]')?.dataset.unit;
	const formNumbers = () => boxes().map(i => (i.disabled ? '' : i.value)).join();
	const setBox = (input, n) => {
		if (Number(input.value) === n && String(input.value).trim() !== '') { return; }
		input.value = String(n);
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new Event('change', { bubbles: true }));
	};
	function clearForm() {
		const all = allBox();
		if (all?.checked) { all.click(); }
		model.table.querySelectorAll('tr.call-village .troop-request-selector').forEach(x => { if (x.checked && !x.disabled) { x.click(); } });
		boxes().forEach(i => { if (!i.disabled && Number(i.value)) { setBox(i, 0); } });
	}
	// W ilu polach formularz różni się od partii (pola spoza partii mają mieć 0)
	function formDiff(batch) {
		const want = new Map(batchRows(batch).map(r => [r.id, r.send]));
		let diffs = 0;
		for (const input of boxes()) {
			if (!input.disabled && (Number(input.value) || 0) !== (want.get(boxId(input))?.[boxUnit(input)] || 0)) { diffs++; }
		}
		for (const [id, send] of want) {
			for (const u of UNITS) { if (send[u] > 0 && (!inputOf(id, u) || inputOf(id, u).disabled)) { diffs++; } }
		}
		return diffs;
	}
	const late = (r, times, o, now) => UNITS.some(u => r.send[u] > 0 && ((o.before != null && now + times[u] > o.before) || (o.after != null && now + times[u] < o.after)));
	const TOO_LATE = () => tx('Nie wszystkie wioski z tej partii dotrą w podanym czasie. Opracuj plan ponownie.', 'Not all villages of this batch would arrive in the chosen time. Make the plan again.');

	function fillBatch(index) {
		if (!sameStored()) { throw Error(OTHER_TAB); }
		const fresh = readTable();
		if (fresh.key !== state.target) { throw Error(tx('W formularzu jest inny cel niż w planie.', 'The form has a different target than the plan.')); }
		model = fresh;
		const now = serverNow(), o = state.opts;
		const live = new Map(fresh.rows.map(r => [r.id, r]));
		const rows = batchRows(state.plan.batches[index]);

		// Najpierw sprawdzenie, dopiero potem zmiany w formularzu
		const gone = rows.filter(r => !live.has(r.id)).length;
		if (gone) { throw Error(tx(`Na stronie nie widać ${gone === 1 ? '1 wioski' : fmt(gone) + ' wiosek'} z tej partii. Wybierz tę samą grupę co przy planowaniu albo opracuj plan ponownie.`, `${vil(gone)} of this batch ${gone === 1 ? 'is' : 'are'} not shown on this page. Choose the same group as when planning, or make the plan again.`)); }
		for (const r of rows) {
			const v = live.get(r.id);
			for (const u of UNITS) {
				if (r.send[u] > Math.max(0, v.counts[u] - (r.send[u] ? o.reserve[u] || 0 : 0)) && r.send[u]) {
					throw Error(tx(`${v.name}: za mało wojsk (${UNIT_NAMES[u]}: w planie ${fmt(r.send[u])}, w wiosce ${fmt(v.counts[u])}). Opracuj plan ponownie.`, `${v.name}: not enough troops (${UNIT_NAMES[u]}: ${fmt(r.send[u])} planned, ${fmt(v.counts[u])} in the village). Make the plan again.`));
				}
				if (r.send[u] && (o.before != null || o.after != null) && (now == null || v.times[u] == null)) { throw Error(tx('Nie widzę czasu przejazdu wojsk.', 'The travel time of the troops is not visible.')); }
			}
			if (late(r, v.times, o, now)) { throw Error(TOO_LATE()); }
		}

		// Zaznacza w grze kolumny jednostek i tylko wioski z tej partii – nigdy przycisku wysyłania
		for (const u of UNITS) {
			const col = model.form.querySelector('#checkbox_' + u);
			if (col && !col.checked && !col.disabled && rows.some(r => r.send[u])) { col.click(); }
		}
		const all = allBox();
		if (all?.checked) { all.click(); }
		const want = new Map(rows.map(r => [r.id, r.send])), chosen = new Set(want.keys());
		for (const v of fresh.rows) {
			const box = selector(v.id);
			if (!box || box.disabled) { continue; }
			if (box.checked !== chosen.has(v.id)) { box.click(); }
			// po „Wstecz” wioska bywa zaznaczona, a jej pola zablokowane
			else if (box.checked && UNITS.some(u => want.get(v.id)[u] && inputOf(v.id, u)?.disabled)) { box.click(); box.click(); }
		}
		const stop = text => { clearForm(); throw Error(text); };
		if (rows.some(r => !selector(r.id)?.checked)) { stop(tx('Nie udało się zaznaczyć wiosek. Odśwież stronę i spróbuj jeszcze raz.', 'The villages could not be selected. Refresh the page and try again.')); }
		for (const r of rows) {
			for (const u of UNITS) {
				if (!r.send[u]) { continue; }
				const input = inputOf(r.id, u);
				if (!input || input.disabled || input.readOnly) { stop(tx(`Pole ${UNIT_NAMES[u]} jest zablokowane. Zaznacz tę jednostkę w nagłówku tabeli gry i spróbuj jeszcze raz.`, `The field ${UNIT_NAMES[u]} is locked. Tick this unit in the header of the game table and try again.`)); }
			}
		}
		const snap = {};
		rows.forEach(r => { snap[r.id] = UNITS.map(u => live.get(r.id).counts[u]); });
		try { saveState({ ...state, pending: { batch: index, at: Date.now(), snap, group: readGroup().name, submitted: 0 } }); } catch (e) { stop(e.message); }
		// Wszystkie pozostałe aktywne pola (też tarany, rycerz, szlachta) na zero
		for (const input of boxes()) { if (!input.disabled) { setBox(input, want.get(boxId(input))?.[boxUnit(input)] || 0); } }
		filledHere = true;
		guardOff = {};
		submitted = false;
		msg('');
		const changed = () => { if (filledHere && state?.pending && formDiff(state.plan.batches[state.pending.batch])) { msg(esc(tx('Gra zmieniła liczby w formularzu. Nie wysyłaj, kliknij „Następny krok”.', 'The game changed the numbers in the form. Do not send, click “Next step”.')), true); return true; } return false; };
		render();
		if (!changed()) {
			setTimeout(() => { if (!$k('step')?.hidden) { changed(); } }, 400);   // gdyby gra poprawiła pola chwilę później
			showSendButton();
		}
	}
	// Tylko przewija stronę do przycisku wysyłania
	const showSendButton = () => { try { document.querySelector('#place_call_form_submit').scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { /* stara przeglądarka */ } };

	const ALREADY = () => tx('Ta partia została już wysłana z tej strony. Jeśli strona się nie przeładuje, odśwież ją.', 'This batch has already been sent from this page. If the page does not reload, refresh it.');
	// Czy na tej stronie wolno jeszcze coś zmieniać. Gdy nie, formularz jest zerowany, żeby nic nie poszło dwa razy
	function pageOk() {
		if (filledHere && submitted) { msg(esc(ALREADY()), true); return false; }
		if (!stale && sameStored() && !sentElsewhere()) { return true; }
		if (filledHere) { clearForm(); filledHere = false; }
		stale = true;
		render();
		msg(esc(OTHER_TAB), true);
		showStep(false);
		panel.scrollIntoView({ block: 'start' });
		return false;
	}
	// Wpisuje partię; gdy się nie da, formularz jest zerowany, partia wraca na listę czekających i okno mówi dlaczego
	function tryFill(index, prefix) {
		if (!pageOk()) { return; }
		try { fillBatch(index); } catch (e) {
			if (filledHere) { clearForm(); }
			filledHere = false;
			try { if (state?.pending) { saveState({ ...state, pending: null }); } } catch (_) { /* powód jest już w komunikacie */ }
			render();
			msg((prefix ? prefix + ' ' : '') + esc(e.message), true);
		}
	}

	// Zapamiętuje, że gracz kliknął wysyłanie. Gdy sam zmienił liczby, partia dostaje te z formularza
	function markSubmitted() {
		submitted = true;
		noteSent();
		const n = state.pending.batch, batches = state.plan.batches.slice(), pending = { ...state.pending, submitted: Date.now() };
		if (guardOff.numbers && formDiff(batches[n])) {
			const sent = new Map();
			for (const i of boxes()) {
				const id = boxId(i), u = boxUnit(i), v = i.disabled ? 0 : Math.floor(Number(i.value) || 0);
				if (v > 0 && UNITS.includes(u)) { if (!sent.has(id)) { sent.set(id, zeros()); } sent.get(id)[u] = v; }
			}
			if (sent.size) {
				batches[n] = { ...batches[n], rows: [...sent].map(([id, send]) => packRow({ id, send })) };
				const live = new Map(model.rows.map(r => [r.id, r]));
				pending.snap = Object.fromEntries([...sent.keys()].map(id => [id, UNITS.map(u => live.get(id)?.counts[u] || 0)]));
			}
		}
		try { saveState({ ...state, plan: { ...state.plan, batches }, pending }); } catch (_) { /* brak miejsca: po przeładowaniu okno zapyta */ }
	}

	// Przed wysłaniem sprawdza, czy formularz to nadal wpisana partia. Niczego nie klika, tylko zatrzymuje pomyłkę.
	function guard(e, confirming) {
		if (!filledHere || !state?.pending) { return; }
		if (e.type === 'click' && !confirming) {
			const b = e.target.closest('input[type=submit],button[type=submit],#place_call_form_submit');
			if (!b || b.classList.contains('evt-button-fill')) { return; }
		}
		const stop = () => {
			e.preventDefault(); e.stopImmediatePropagation();
			if (confirming) { document.querySelector('.btn-confirm-no')?.click(); }   // zamyka pytanie gry bez wysyłania
		};
		if (!pageOk()) { stop(); return; }
		if (formTarget()?.join('|') !== state.target) { stop(); followTarget(); return; }
		const batch = state.plan.batches[state.pending.batch], o = state.opts, now = serverNow();
		const live = new Map(model.rows.map(r => [r.id, r]));
		// zgoda dotyczy tylko powodu, który gracz widział, i tylko tych samych liczb
		const agreed = kind => guardOff.numbers === formNumbers() && guardOff.kinds.includes(kind);
		let why = '', kind = '';
		if (!agreed('numbers') && formDiff(batch)) { kind = 'numbers'; why = tx('Liczby w formularzu są inne niż w planie.', 'The numbers in the form are different from the plan.'); }
		else if (!agreed('late') && (o.before != null || o.after != null) && batchRows(batch).some(r => late(r, live.get(r.id)?.times || {}, o, now))) { kind = 'late'; why = TOO_LATE(); }
		if (!why) { if (e.type === 'submit' && !('FormDataEvent' in window)) { markSubmitted(); } return; }
		stop();
		ask(`<span class="warn">${tx('Nie wysłano.', 'Not sent.')}</span> ${esc(why)}`, [
			[tx('Wpisz jeszcze raz', 'Fill in again'), () => tryFill(state.pending.batch)],
			[tx('Wyślę mimo to', 'Send anyway'), () => { guardOff = { numbers: formNumbers(), kinds: guardOff.numbers === formNumbers() ? [...guardOff.kinds, kind] : [kind] }; msg(esc(tx(`Kliknij „${SEND}” jeszcze raz.`, `Click “${SEND}” again.`))); showSendButton(); }]
		]);
		panel.scrollIntoView({ block: 'start' });
	}

	// ---------- Czy partia wyszła ----------
	// Porównuje stany wiosek z chwilą wpisania partii
	function verdict() {
		const p = state.pending, batch = state.plan.batches[p.batch];
		const live = new Map(model.rows.map(r => [r.id, r]));
		const places = new Set(batch.rows.map(r => live.get(String(r[0]))?.xy.join('|')));
		const exact = p.submitted && Array.isArray(p.refused) && p.refused.every(c => places.has(c));   // gra sama powiedziała, kto nie wysłał
		const out = { sent: 0, not: 0, unknown: 0, total: batch.rows.length, units: zeros() };
		for (const r of batchRows(batch)) {
			const v = live.get(r.id), before = p.snap?.[r.id];
			// wioska bez wojsk znika z listy, gdy w grze zaznaczone jest „Ukryj puste wioski” (liczy się tylko w tej samej grupie)
			const emptied = !v && emptyHidden() && full === 'yes' && !!p.group && p.group === readGroup().name;
			if (exact && v) {
				if (p.refused.includes(v.xy.join('|'))) { out.not++; } else { out.sent++; add(out.units, r.send); }
				continue;
			}
			if (!Array.isArray(before) || (!v && !emptied)) { out.unknown++; continue; }
			const planned = UNITS.reduce((a, u) => a + r.send[u], 0);
			const drop = UNITS.reduce((a, u, k) => a + Math.min(r.send[u], Math.max(0, (before[k] || 0) - (v ? v.counts[u] : 0))), 0);
			if (drop * 2 >= planned) { out.sent++; add(out.units, r.send); } else { out.not++; }
			// ubyło wyraźnie więcej, niż było w partii: część wojsk poszła gdzie indziej
			if (UNITS.some((u, k) => r.send[u] > 0 && (before[k] || 0) - (v ? v.counts[u] : 0) > r.send[u] + Math.max(10, r.send[u] / 10))) { out.odd = true; }
		}
		return out;
	}
	// Czy gracz kliknął wysyłanie tej partii. Zapis z 1.4.0 tego nie wie, tam wystarczy ubytek wojsk
	const clicked = () => state.pending.submitted === undefined || !!state.pending.submitted;
	// Po odmowie gra pokazuje na stronie czerwone pole z błędem
	const gameError = () => [...document.querySelectorAll('.error_box, .error')].some(x => !panel.contains(x) && x.offsetParent && x.textContent.trim()) || !!state?.pending?.why;
	function confirmBatch(got) {
		const i = state.pending.batch;
		saveState({ ...state, done: [...state.done, i], got: got ? { ...state.got, [i]: got } : state.got, pending: null });
		filledHere = false;
		return i;
	}
	const sentText = i => tx(`Partia ${i + 1} wysłana.`, `Batch ${i + 1} sent.`);
	// Zapisuje partię jako wysłaną i od razu wpisuje następną (jedno kliknięcie gracza = jedna partia)
	function confirmAndGo(got) {
		if (!pageOk()) { return; }
		const i = confirmBatch(got), next = nextOpen();
		if (next >= 0) { tryFill(next, sentText(i)); } else { render(); msg(''); }
	}
	// Po wysłaniu i ponownym uruchomieniu: gdy wszystkie wioski z partii wysłały, nie trzeba o nic pytać
	function autoAdvance() {
		if (!state?.pending || filledHere) { return false; }
		const v = verdict();
		if (v.sent !== v.total || v.odd || !clicked() || gameError()) { return false; }
		confirmAndGo(null);
		return true;
	}

	// ---------- Rysowanie ----------
	const line = (t, sep) => UNITS.filter(u => t[u] > 0).map(u => `<span class="gap">${icon(u)} ${fmt(t[u])}</span>`).join(sep || ' ');
	const dayStart = t => new Date(t).setHours(0, 0, 0, 0);
	function clock(t) {
		const d = new Date(t), days = Math.round((dayStart(t) - dayStart(serverNow() ?? t)) / 864e5);
		const day = days === 0 ? tx('dziś', 'today') : days === 1 ? tx('jutro', 'tomorrow') : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`;
		return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}
	function arrival(rows, live) {
		const now = serverNow();
		const ts = rows.map(r => { const v = live.get(r.id); return v ? Math.max(...UNITS.filter(u => r.send[u] > 0).map(u => v.times[u] ?? NaN)) : NaN; });
		if (now == null || !ts.length || ts.some(Number.isNaN)) { return '–'; }
		const a = clock(now + Math.min(...ts)), b = clock(now + Math.max(...ts));
		return a === b ? a : `<span class="nw">${a}</span> – <span class="nw">${b}</span>`;
	}
	function renderInfo() {
		const group = readGroup();
		full = completeness(model, group);
		const own = Number(gd.player?.villages) || 0;
		const near = [...document.querySelectorAll('#command_target *')].map(x => x.textContent.trim().replace(/\s+/g, ' ')).filter(t => t.length < 60 && t.includes(`(${model.key})`)).sort((a, b) => a.length - b.length)[0];
		const target = near ? near.slice(0, near.indexOf(`(${model.key})`)) + `(${model.key})` : model.key;
		const count = full === 'no' && group.all && own ? tx(`widać ${fmt(model.lines)} z ${fmt(own)} wiosek`, `${fmt(model.lines)} of ${vil(own)} shown`)
			: full === 'yes' ? vil(model.lines) : tx(`widać ${fmt(model.lines)} ${form3(model.lines, 'wioskę', 'wioski', 'wiosek')}`, `${vil(model.lines)} shown`);
		$k('info').innerHTML = `<span class="nw">${tx('Cel', 'Target')}: <b>${esc(target)}</b></span> <span>${group.name ? `${tx('Grupa', 'Group')}: <b>${esc(group.name)}</b>, ` : ''}${count}</span>`;
		renderNotice();
	}
	// Off liczy się tu dopiero po zaznaczeniu
	function renderNotice() {
		const none = !model.rows.some(r => DEF.some(u => r.counts[u] > 0 && (!OFF.includes(u) || ON[u]?.checked)));
		const text = [];
		if (model.unread) { text.push(tx(`nie umiem odczytać ${model.unread === 1 ? '1 wioski' : fmt(model.unread) + ' wiosek'} z tej strony, plan ich nie obejmie.`, `${vil(model.unread)} on this page could not be read and will not be in the plan.`)); }
		if (full === 'no') { text.push(tx('to nie są wszystkie wioski z tej grupy.', 'these are not all villages of this group.')); }
		if (full === 'maybe') { text.push(tx('ta grupa może mieć więcej wiosek, niż tu widać.', 'this group may have more villages than shown here.')); }
		if (!model.rows.length) { if (!model.unread) { text.push(tx('w tej grupie nie ma wiosek, z których można wysłać wsparcie.', 'this group has no villages that can send support.')); } }
		else if (none) { text.push(full === 'yes' ? tx('w tych wioskach nie ma wolnego deffa. Wybierz inną grupę.', 'there is no free defense in these villages. Choose another group.') : tx('Na tej stronie żadna wioska nie ma wolnego deffa.', 'No village on this page has free defense.')); }
		const size = pageSizeInput();
		const canShow = full !== 'yes' && size && Number(size.value) < 1000;
		if (full !== 'yes' && !canShow) { text.push(tx('Wybierz w grze mniejszą grupę.', 'Choose a smaller group in the game.')); }
		$k('notice').innerHTML = text.length ? `<div class="bar"><span><b class="warn">${tx('Uwaga:', 'Note:')}</b> ${text.join(' ')}</span>${canShow ? btn('showall', tx('Pokaż wszystkie', 'Show all')) : ''}</div>` : '';
	}
	// Podsumowanie obok „Opracuj plan”, zielone kafelki i liczby „Do wysłania”
	function update() {
		panel.classList.toggle('ready', !!state && $k('settings').hidden);   // na telefonie „Opracuj plan” schodzi wtedy na dół
		for (const u of units) { ON[u].closest('.tile').classList.toggle('on', ON[u].checked); }
		renderNotice();
		$k('kind').textContent = kind();
		const shown = !$k('settings').hidden;
		let o = null;
		try { o = readOptions(); } catch (_) { /* pole w trakcie wpisywania */ }
		const have = zeros();
		const every = o && { ...o, enabled: Object.fromEntries(units.map(u => [u, true])) };
		model.rows.forEach(r => add(have, every && (model.fits || (o.after == null && o.before == null)) ? capsOf(r, every) : r.counts));
		panel.querySelectorAll('[data-have]').forEach(s => { const n = have[s.dataset.have]; s.textContent = n < 1e6 ? fmt(n) : (n / 1e6).toFixed(1).replace('.', tx(',', '.')) + tx(' mln', 'M'); });
		const s = $k('summary'), changed = state && (!o || optionsKey(o) !== optionsKey(state.opts));
		if ($k('again')) { $k('again').hidden = !!changed; }   // po zmianie ustawień liczy się tylko „Opracuj plan”
		if (changed) {
			s.innerHTML = `<span class="warn">${tx('Ustawienia zmienione. Opracuj plan ponownie.', 'Settings changed. Make the plan again.')}</span>`;
		} else if (!o) { s.textContent = ''; }
		else if (shown) {
			const other = defUnits.filter(u => o.enabled[u] && o.weights[u] !== 1).map(u => `${icon(u)} = ${o.weights[u]}`).join(', ');
			s.innerHTML = o.deff || o.spy ? `${tx('Razem', 'Total')}: <b>${amount(o.deff, o.spy)}</b>${other ? ` <span class="g nw">(${other})</span>` : ''}` : '';
		} else {
			const order = o.inputMode === 'packs' ? tx(`${packsText(o.packs)} po ${fmt(o.packSize)}${o.spy ? `, zwiad ${o.spyPer} na paczkę` : ''}.`, `${packsText(o.packs)} of ${fmt(o.packSize)}${o.spy ? `, ${o.spyPer} ${o.spyPer === 1 ? 'scout' : 'scouts'} per pack` : ''}.`) : amount(o.deff, o.spy) + '.';
			const time = o.after == null && o.before == null ? tx('Dotarcie dowolne.', 'Any arrival time.')
				: `${tx('Dotarcie', 'Arrival')}${o.after != null ? tx(' od ', ' from ') + clock(o.after) : ''}${o.before != null ? tx(' do ', ' by ') + clock(o.before) : ''}.`;
			s.innerHTML = `${order} ${time}`;
		}
	}
	function showSettings(on) {
		$k('settings').hidden = !on;
		act('toggle').textContent = on ? tx('Ukryj ustawienia', 'Hide settings') : tx('Pokaż ustawienia', 'Show settings');
		act('toggle').setAttribute('aria-expanded', String(on));
		update();
	}
	function showMore(on) {
		$k('more').hidden = !on;
		act('more').textContent = (on ? '▾ ' : '▸ ') + tx('Więcej ustawień', 'More settings');
		act('more').setAttribute('aria-expanded', String(on));
	}
	function showMoreFor(field) {
		if ($k('settings').contains(field)) { showSettings(true); }
		if ($k('more').contains(field)) { showMore(true); }
	}
	const missText = (m, o = state.opts) => {
		const size = o.packSize;
		return [m.deff ? (o.inputMode === 'packs' ? packsText(Math.ceil(m.deff / size)).replace(/^1 paczka$/, '1 paczkę') : deffText(m.deff)) : '', m.spy ? spyText(m.spy) : ''].filter(Boolean).join(' + ');
	};
	function render() {
		const out = $k('out');
		if (!state) { out.innerHTML = ''; update(); return; }
		const p = state.plan, o = state.opts, live = new Map(model.rows.map(r => [r.id, r]));
		const already = anyUnits(state.before), size = o.packSize;
		const lack = Math.max(0, p.wantDeff - p.deff), lackSpy = p.shortage.spy;
		const off = OFF.reduce((a, u) => a + p.totals[u] * o.weights[u], 0);
		const offText = off ? `<br>${tx(`w tym ${fmt(off)} offa`, `including ${fmt(off)} offense`)}` : '';
		let html = `<table class="vis res"><tr><th style="width:50%">${already ? tx('Dobrane', 'Added') : tx('Obstawa', 'Support')}</th><th>${tx('Wioski', 'Villages')}</th></tr>
			<tr><td class="top"><b>${fmt(p.deff)}</b>${kind()}${o.inputMode === 'packs' ? tx(`, czyli ${fmt(Math.floor(p.deff / size))} z ${ofPacks(Math.ceil(p.wantDeff / size))}`, `, ${fmt(Math.floor(p.deff / size))} of ${packsText(Math.ceil(p.wantDeff / size))}`) : ''}${offText}</td>
			<td class="top"><b>${fmt(p.stats?.villages ?? new Set(p.batches.flatMap(b => b.rows.map(r => r[0]))).size)}</b>${p.stats?.maxDeff ? (p.stats.villages === 1 ? tx(`wysyła ${fmt(p.stats.maxDeff)} ${kind()}`, `sends ${fmt(p.stats.maxDeff)} ${kind()}`) : p.stats.minDeff === p.stats.maxDeff ? tx(`po ${fmt(p.stats.maxDeff)} ${kind()} z każdej`, `${fmt(p.stats.maxDeff)} ${kind()} from each`) : tx(`po ${fmt(p.stats.minDeff)}–${fmt(p.stats.maxDeff)} ${kind()} z każdej`, `${fmt(p.stats.minDeff)}–${fmt(p.stats.maxDeff)} ${kind()} from each`)) : ''}</td></tr></table>`;
		if (lack || lackSpy) { html += `<div class="bar"><span><b class="warn">${tx('Brakuje', 'Missing')}: ${amount(lack, lackSpy)}.</b> ${esc(state.why || '')}</span></div>`; }

		// Najważniejszy wiersz: co teraz zrobić
		const i = nextOpen();
		html += '<div data-k="step">';
		if (state.pending && filledHere) {
			const n = state.pending.batch, next = p.batches.findIndex((_, j) => j !== n && !state.done.includes(j));
			html += `<div class="bar">${btn('next', tx('Następny krok', 'Next step'), 'big')}<span><b>${tx(`Teraz kliknij „${esc(SEND)}”`, `Now click “${esc(SEND)}”`)}</b> (${tx('partia', 'batch')} ${n + 1}). ${next >= 0
				? tx(`Gdy strona się przeładuje, uruchom skrypt jeszcze raz, wpisze partię ${next + 1}.`, `When the page reloads, run the script again and it will fill in batch ${next + 1}.`)
				: tx('Gdy strona się przeładuje, uruchom skrypt jeszcze raz, sprawdzi, czy wszystko wyszło.', 'When the page reloads, run the script again and it will check that everything was sent.')}</span></div>`;
		} else if (state.pending) {
			const n = state.pending.batch, v = verdict();
			const YES = ['sent', tx('Tak, wysłana', 'Yes, sent')], NO = ['unsent', tx('Nie, wpisz jeszcze raz', 'No, fill in again')];
			const was = tx(`Czy partia ${n + 1} została wysłana?`, `Was batch ${n + 1} sent?`), check = (state.pending.why ? tx('Gra odmówiła: ', 'The game refused: ') + esc(state.pending.why) + '. ' : '') + tx('Sprawdź rozkazy w grze.', 'Check your commands in the game.');
			const [text, list] = v.unknown ? [`${was} <span class="g">${tx(`Nie widać tu ${v.unknown} z ${v.total} jej wiosek.`, `${v.unknown} of its ${vil(v.total)} ${v.unknown === 1 ? 'is' : 'are'} not shown here.`)}${state.pending.why ? ' ' + check : ''}</span>`, [YES, NO]]
				: v.sent === v.total ? [`${was} <span class="g">${state.pending.why ? check : gameError() ? tx('Gra pokazała błąd.', 'The game has shown an error.') + ' ' + check : !clicked() ? tx('Tych wojsk nie ma już w wioskach, ale nie kliknięto wysyłania tej partii.', 'These troops are no longer in the villages, but sending this batch was not clicked.') : tx('Z wiosek ubyło więcej wojsk, niż było w tej partii.', 'More troops have left the villages than there were in this batch.') + ' ' + check}</span>`, clicked() ? [YES, NO] : [NO, YES]]
				: v.sent ? [`${tx(`Partia ${n + 1}: wojska wyszły z ${v.sent} z ${v.total} ${v.total === 1 ? 'wioski' : 'wiosek'}.`, `Batch ${n + 1}: the troops have left ${v.sent} of ${vil(v.total)}.`)} <span class="g">${clicked() ? check : tx('Nie kliknięto jednak wysyłania tej partii.', 'But sending this batch was not clicked.')}</span>`,
					(list => (clicked() ? list : list.reverse()))([['partial', tx(`${form3(v.sent, 'Wysłała', 'Wysłały', 'Wysłało')} ${vil(v.sent)}, dalej`, `${vil(v.sent)} sent, continue`)], ['sent', tx('Wysłały wszystkie', 'All of them sent')], ['unsent', tx('Nie wyszła, wpisz jeszcze raz', 'Not sent, fill in again')]])]
				// kliknięto i gra nie pokazała błędu: najpewniej wyszła, a wojska wróciły albo się dorekrutowały
				: state.pending.submitted && !gameError() ? [`${tx(`Kliknięto wysyłanie partii ${n + 1}, ale wojsk w wioskach nie ubyło.`, `Sending batch ${n + 1} was clicked, but the troops in the villages have not dropped.`)} <span class="g">${tx('Mogły wrócić albo się dorekrutować.', 'They may have come back, or new ones were recruited.')} ${check}</span>`, [YES, NO]]
				: clicked() ? [`${tx(`Wygląda na to, że partia ${n + 1} nie wyszła.`, `It looks like batch ${n + 1} was not sent.`)} <span class="g">${check}</span>`, [['sent', tx('Jednak wysłana', 'It was sent')], ['unsent', tx('Wpisz jeszcze raz', 'Fill in again')]]]
					: [tx(`Partia ${n + 1} jest niewysłana.`, `Batch ${n + 1} is not sent yet.`), [['unsent', tx('Wpisz jeszcze raz', 'Fill in again')], ['sent', tx('Jednak wysłana', 'It was sent')]]];
			html += `<div class="bar"><span><b>${text}</b></span></div><div class="bar">${list.map(([a, t]) => btn(a, t)).join('')}</div>`;
		} else if (i >= 0) {
			html += `<div class="bar">${btn('next', tx('Następny krok', 'Next step'), 'big')}<span>${tx(`Wpisze partię ${i + 1} do formularza gry.`, `Fills batch ${i + 1} into the game form.`)}</span></div>`;
		} else {
			const sent = sentAll(), m = missing(), d = deffOf(sent, o.weights);
			const packs = o.inputMode === 'packs' ? tx(` (${fmt(Math.floor(d / size))} z ${ofPacks(Math.ceil(o.deff / size))})`, ` (${fmt(Math.floor(d / size))} of ${packsText(Math.ceil(o.deff / size))})`) : '';
			html += `<div class="bar"><span><b>${m.deff || m.spy ? tx('Wysłano', 'Sent') : tx('Gotowe, wysłano', 'Done, sent')}: ${amount(d, sent.spy)}</b>${packs}.</span></div>`;
			if (m.deff || m.spy) { html += `<div class="bar" data-k="again">${btn('topup', tx('Dobierz brakujące: ', 'Add the missing: ') + missText(m), 'big')}${btn('fresh', tx('Nowa obstawa od zera', 'New support from scratch'))}</div>`; }
		}

		html += '</div>';

		const rows = p.batches.map((b, j) => {
			const done = state.done.includes(j), now = state.pending?.batch === j;
			const st = done ? '✓ ' + (state.got[j] ? tx('wysłana częściowo', 'partly sent') : tx('wysłana', 'sent')) : now ? `<b>${filledHere ? tx('wpisana', 'filled in') : tx('sprawdź', 'check')}</b>`
				: tx('czeka', 'waiting') + (j !== i && (!state.pending || filledHere) ? ` <span class="nw">(${link('pick_' + j, tx('wpisz tę', 'fill in this one'))})</span>` : '');
			return `<tr class="${done ? 'g' : ''}"><td>${now ? `<b>${j + 1}</b>` : j + 1}</td><td>${line(state.got[j] || batchSum(b))}</td><td>${vil(state.got[j]?.villages ?? b.rows.length)}</td><td>${done ? '' : arrival(batchRows(b), live)}</td><td>${st}</td></tr>`;
		}).join('');
		html += `<table class="vis bt"><tr><th style="width:8%">${tx('Partia', 'Batch')}</th><th>${tx('Wojska', 'Troops')}</th><th style="width:14%">${tx('Ile wiosek', 'Villages')}</th><th style="width:28%">${tx('Dotarcie, jeśli teraz', 'Arrival if sent now')}</th><th style="width:19%">${tx('Stan', 'Status')}</th></tr>${rows}</table>
			<div class="links">${link('villages', tx('Pokaż wioski', 'Show villages'))} ${link('copy', tx('Kopiuj listę', 'Copy list'))} ${state.pending && filledHere ? link('unfill', tx('Cofnij wpis', 'Undo filling')) : ''} ${!state.pending && state.done.length ? link('undo', tx(`Partia ${state.done.at(-1) + 1} jednak nie wyszła`, `Batch ${state.done.at(-1) + 1} was not sent after all`)) : ''} ${link('delete', tx('Usuń plan', 'Delete plan'))}</div>
			<div data-k="list"></div>`;
		out.innerHTML = html;
		update();
	}
	function perVillage() {
		const all = new Map();
		state.plan.batches.forEach(b => batchRows(b).forEach(r => all.set(r.id, add(all.get(r.id) || zeros(), r.send))));
		return all;
	}
	function toggleVillages() {
		const box = $k('list');
		if (box.querySelector('table')) { box.innerHTML = ''; act('villages').textContent = tx('Pokaż wioski', 'Show villages'); return; }
		const live = new Map(model.rows.map(r => [r.id, r])), us = UNITS.filter(u => state.plan.totals[u] > 0);
		const rows = [...perVillage()].map(([id, s]) => { const v = live.get(id); return `<tr><td>${v ? esc(v.name) : `<span class="g">${tx('nie ma na stronie', 'not on this page')}</span>`}</td><td>${v ? v.dist.toFixed(1) : '–'}</td>${us.map(u => `<td>${s[u] ? fmt(s[u]) : ''}</td>`).join('')}</tr>`; }).join('');
		box.innerHTML = `<div class="scroll"><table class="vis"><tr><th>${tx('Wioska', 'Village')}</th><th>${tx('Odległość', 'Distance')}</th>${us.map(u => `<th>${icon(u)}</th>`).join('')}</tr>${rows}</table></div>`;
		act('villages').textContent = tx('Ukryj wioski', 'Hide villages');
	}
	function copyList() {
		const live = new Map(model.rows.map(r => [r.id, r]));
		const text = `${tx('Cel', 'Target')}: ${state.target}\n` + state.plan.batches.map((b, i) => `\n${tx('Partia', 'Batch')} ${i + 1}\n` + batchRows(b).map(r =>
			`${live.get(r.id)?.xy.join('|') || r.id}: ${UNITS.filter(u => r.send[u]).map(u => `${UNIT_NAMES[u]} ${r.send[u]}`).join(', ')}`).join('\n')).join('\n');
		const area = document.createElement('textarea');
		area.readOnly = true; area.rows = 8; area.value = text;
		$k('list').replaceChildren(area);
		act('villages').textContent = tx('Pokaż wioski', 'Show villages');
		area.select();
		let ok = false;
		try { ok = document.execCommand('copy'); } catch (_) { /* gracz skopiuje sam z pola */ }
		msg(ok ? tx('Lista skopiowana.', 'List copied.') : tx('Skopiuj listę z pola na dole.', 'Copy the list from the box below.'));
	}

	// ---------- Opracowanie planu ----------
	function generate(topUp) {
		model = readTable();
		renderInfo();
		const o = readOptions();
		checkOptions(o);
		const before = topUp ? sentAll() : zeros();
		const plan = makePlan(model.rows, { ...o, already: before, maxRows: window.mobile || document.getElementById('mobileContent') ? PHONE_BATCH : 0 });
		if (!plan.wantDeff && !plan.wantSpy) { throw Error(tx('Wysłano już tyle, ile trzeba.', 'Enough has already been sent.')); }
		if (!plan.batches.length || (plan.wantDeff && !plan.deff && !plan.totals.spy)) { throw Error(tx('Nie ma czego wysłać. ', 'There is nothing to send. ') + reason(o, !plan.wantDeff, plan.wantDeff, plan.missingDeff)); }
		const deffs = plan.rows.map(r => deffOf(r.send, o.weights)).filter(x => x > 0);
		if (filledHere) { clearForm(); filledHere = false; }
		saveState({
			schema: 3, version: VERSION, target: model.key, created: Date.now(), opts: o, before,
			why: plan.missingDeff ? reason(o, false, plan.wantDeff, plan.missingDeff) : plan.shortage.spy ? reason(o, true) : '',
			plan: {
				batches: plan.batches.map(b => ({ units: b.units, rows: b.rows.map(packRow) })),
				totals: plan.totals, deff: plan.deff, wantDeff: plan.wantDeff, wantSpy: plan.wantSpy, shortage: plan.shortage,
				stats: { villages: plan.rows.length, minDeff: deffs.length ? Math.min(...deffs) : 0, maxDeff: deffs.length ? Math.max(...deffs) : 0 }
			},
			done: [], got: {}, pending: null
		});
		savePrefs();
		msg('');
		showSettings(false);
		render();
		if (panel.getBoundingClientRect().top < 0) { panel.scrollIntoView(); }
	}
	function planClicked() {
		if (state?.pending && !filledHere) {
			if (clicked() && !gameError() && !verdict().odd && verdict().sent === state.plan.batches[state.pending.batch].rows.length) { confirmBatch(null); } else { throw Error(tx(`Najpierw odpowiedz niżej, czy partia ${state.pending.batch + 1} wyszła.`, `First answer below if batch ${state.pending.batch + 1} was sent.`)); }
		}
		const sent = sentAll();
		if (!anyUnits(sent)) { generate(false); return; }
		const o = readOptions();
		checkOptions(o);
		const d = deffOf(sent, o.weights);
		// „Maks.” liczy to, co jest teraz w wioskach, więc dobieramy tyle ponad już wysłane
		const top = { ...o };
		if (autoMax) {
			if (o.inputMode === 'packs') { top.packs = Math.floor((o.deff + d) / o.packSize); top.deff = top.packs * o.packSize; top.spy = o.enabled.spy ? top.packs * o.spyPer : 0; }
			else { top.deff = o.deff + d; top.spy = o.spy + sent.spy; }
		}
		const m = { deff: Math.max(0, top.deff - d), spy: Math.max(0, top.spy - sent.spy) };
		ask(tx(`Do tego celu wysłano już ${amount(d, sent.spy)}.`, `${amount(d, sent.spy)} already sent to this target.`), [
			...(m.deff || m.spy ? [[(autoMax ? tx('Dobierz jeszcze: ', 'Add more: ') : tx('Dobierz brakujące: ', 'Add the missing: ')) + missText(m, o), () => {
				if (autoMax) { autoMax = null; if (top.inputMode === 'packs') { F.packs.value = String(top.packs); } else { F.deff.value = String(top.deff); F.spy.value = String(top.spy); } }
				generate(true);
			}]] : []),
			[tx('Nowa obstawa od zera', 'New support from scratch'), () => generate(false)],
			[tx('Anuluj', 'Cancel'), () => { msg(''); update(); }]
		]);
	}
	// „Maks.”: po kliknięciu liczba idzie za zmianami ustawień, dopóki gracz nie wpisze własnej
	let autoMax = null;   // 'packs', 'units' albo null
	function fillMax(mode) {
		const o = readOptions(), total = capacity(o), field = mode === 'units' ? F.deff : F.packs;
		const was = field.value;
		setRadio('mode', mode);
		field.value = String(mode === 'units' ? total : Math.floor(total / o.packSize));
		if (!total) { msg(esc(reason(o)), true); } else if (was === '0' || autoMax !== mode) { msg(''); }
		autoMax = mode;
	}
	function followMax() {
		if (autoMax) { try { fillMax(autoMax); } catch (_) { /* pole w trakcie wpisywania */ } }
	}
	function deletePlan() {
		const drop = () => { if (filledHere) { clearForm(); } saveState(null); filledHere = false; msg(''); render(); showSettings(true); };
		if (!anyUnits(sentAll()) && !(state.pending && !filledHere)) { drop(); return; }
		ask(tx('Skrypt zapomni, ile już wysłano do tego celu. Wojska w drodze zostają bez zmian.', 'The script will forget how much was sent to this target. Troops on the way are not affected.'), [
			[tx('Usuń plan', 'Delete plan'), drop], [tx('Anuluj', 'Cancel'), () => { msg(''); update(); }]
		]);
	}
	// „Następny krok” i skrót przy otwartym oknie
	function nextStep() {
		if (wrongTarget) { if (/^\d+$/.test(wrongTarget.id || '')) { goBack(); } return; }
		if (!state) { msg(tx('Najpierw kliknij „Opracuj plan”.', 'Click “Make plan” first.')); return; }
		if (!pageOk()) { return; }
		if (state.pending && filledHere) {
			if (formDiff(state.plan.batches[state.pending.batch])) { tryFill(state.pending.batch); } else { showSendButton(); }
			return;
		}
		if (state.pending) { if (!autoAdvance()) { panel.scrollIntoView(); } return; }
		if (nextOpen() >= 0) { tryFill(nextOpen()); }
	}
	// Wszystkie wioski na jednej stronie: wpisuje 1000 i klika w grze „Zmień” (jedno kliknięcie = jedna zmiana)
	function showAll() {
		const input = pageSizeInput(), send = input?.form?.querySelector('[type=submit]');
		if (!send) { throw Error(tx('Nie widzę pola z liczbą wiosek na stronie.', 'The “Villages per page” field is not visible.')); }
		input.value = '1000';
		send.click();
	}

	const ACTIONS = {
		toggle: () => showSettings($k('settings').hidden),
		more: () => showMore($k('more').hidden),
		defaults: () => { autoMax = null; setDefaults(); savePrefs(); update(); msg(tx('Przywrócono ustawienia domyślne.', 'Default settings restored.')); },
		plan: planClicked,
		max_packs: () => { fillMax('packs'); update(); savePrefs(); }, max_units: () => { fillMax('units'); update(); savePrefs(); },
		next: nextStep,
		sent: () => confirmAndGo(null),
		partial: () => { const v = verdict(); confirmAndGo({ ...v.units, villages: v.sent }); },
		unsent: () => tryFill(state.pending.batch),
		topup: () => generate(true), fresh: () => generate(false),
		villages: toggleVillages, copy: copyList, delete: deletePlan, showall: showAll,
		unfill: () => { clearForm(); saveState({ ...state, pending: null }); filledHere = false; msg(''); render(); },
		undo: () => {
			const done = state.done.slice(), last = done.pop(), got = { ...state.got };
			delete got[last];
			saveState({ ...state, done, got });
			msg(''); render();
		}
	};
	panel.addEventListener('click', e => {
		const b = e.target.closest('[data-act]');
		if (!b) { return; }
		e.preventDefault();
		e.stopPropagation();
		const a = b.dataset.act;
		if (!['toggle', 'more', 'villages', 'copy', 'showall', 'defaults', 'max_packs', 'max_units'].includes(a) && !wrongTarget && !pageOk()) { return; }
		attempt(() => {
			if (a.startsWith('answer_')) { const fn = answers[+a.slice(7)]; msg(''); fn(); }
			else if (a.startsWith('pick_')) { tryFill(+a.slice(5)); }
			else { ACTIONS[a](); }
		});
	});
	panel.addEventListener('keydown', e => { if (e.key === ' ' && e.target.matches('a[data-act]')) { e.preventDefault(); e.target.click(); } });
	// Wejście do pola zaznacza liczbę, więc wpisana zastępuje starą
	panel.addEventListener('focusin', e => { if (e.target.matches('.n,.time')) { e.target.select(); } });
	panel.addEventListener('mousedown', e => { if (e.button === 0 && e.target.matches('.time')) { e.preventDefault(); e.target.focus(); e.target.select(); } });
	// Sama godzina wystarczy: minuty dostają 00, a pusta data – dziś albo jutro, jeśli ta godzina już minęła
	function completeTime(k, hour) {
		const h = F[k + 'H'], m = F[k + 'M'];
		if (hour && h.value && !m.value) { m.value = '00'; }
		if (hour && !h.value && !Number(m.value)) { m.value = ''; }
		autoDate(k, true);
		if (k === 'after') { autoDate('before'); }
	}
	// Datę wstawioną przez skrypt liczymy od nowa po każdej zmianie godziny lub minut; wybranej przez gracza nie ruszamy
	function autoDate(k, fill) {
		const h = F[k + 'H'], m = F[k + 'M'], d = F[k + 'D'], now = serverNow();
		if (now == null || !/^\d{1,2}$/.test(h.value) || (d.value ? d.dataset.auto !== d.value : !fill)) { return; }
		// „do”: pierwszy taki czas po „Od”, a gdy „Od” jest puste – od teraz
		let from = null;
		if (k === 'before') { try { from = readWhen('after', ''); } catch (_) { /* „Od” w trakcie wpisywania */ } }
		const t = new Date(Math.max(now, from ?? now));
		if (+h.value * 60 + +m.value <= t.getHours() * 60 + t.getMinutes()) { t.setDate(t.getDate() + 1); }
		d.value = d.dataset.auto = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
	}
	panel.addEventListener('focusout', e => {
		const k = e.target.dataset?.f?.match(/^(after|before)([HM])$/);
		if (k) { completeTime(k[1], k[2] === 'H'); if (/^\d$/.test(e.target.value)) { e.target.value = pad(e.target.value); } followMax(); update(); }
	});
	// Wpisanie liczby od razu wybiera linię, do której należy pole
	panel.addEventListener('input', e => {
		const f = e.target.dataset?.f || '';
		if (['packs', 'packSize', 'spyPer'].includes(f)) { setRadio('mode', 'packs'); }
		if (['deff', 'spy'].includes(f)) { setRadio('mode', 'units'); }
		if (/^(after|before)[DHM]$/.test(f)) { setRadio('arr', 'window'); if (f.endsWith('H')) { const m = F[f.slice(0, -1) + 'M']; if (e.target.value && !m.value) { m.value = '00'; } }
			if (!f.endsWith('D')) { autoDate(f.slice(0, -1)); }
			if (f.startsWith('after')) { autoDate('before'); } }
		if (['packs', 'deff'].includes(f) || (autoMax && getRadio('mode') !== autoMax)) { autoMax = null; } else { followMax(); }
		update();
	});
	panel.addEventListener('change', () => { update(); savePrefs(); });
	panel.poShortcut = () => attempt(nextStep);

	// Prawdziwe wysłanie formularza. Gra czasem najpierw pyta w swoim oknie, a wtedy zdarzenia „submit” nie ma
	model.form.addEventListener('formdata', () => { if (filledHere && !submitted && state?.pending && sameStored()) { markSubmitted(); } });
	document.addEventListener('submit', e => { if (e.target === model.form) { guard(e); } }, true);
	document.addEventListener('click', e => { if (model.form.contains(e.target)) { guard(e); } else if (e.target.closest?.('.btn-confirm-yes')) { guard(e, true); } }, true);

	// ---------- Start ----------
	function start() {
		autoMax = null;
		wrongTarget = readRefusal();
		renderInfo();
		setDefaults();
		loadPrefs();
		loadState();
		if (state) { applyPlanOptions(state.opts); }
		showMore(false);
		showSettings(!state);
		render();
		if (wrongTarget) {
			const id = /^\d+$/.test(wrongTarget.id || '');
			$k('body').hidden = act('toggle').hidden = true;
			ask(`<span class="warn">${tx('Na tej stronie jest inny cel. Gra zmienia go sama, gdy którejś wiosce brakuje wojsk.', 'This page has a different target. The game changes it by itself when a village has too few troops.')}</span> ${esc(tx(`Twój cel to ${wrongTarget.target}.`, `Your target is ${wrongTarget.target}.`))}${id ? '' : ' ' + tx('Wybierz go w grze i uruchom skrypt ponownie.', 'Choose it in the game and run the script again.')}`, [
				...(id ? [[tx(`Wróć do celu ${wrongTarget.target}`, `Back to target ${wrongTarget.target}`), goBack]] : []),
				[tx('Zostań przy tym celu', 'Stay with this target'), () => { wrongTarget = null; $k('body').hidden = act('toggle').hidden = false; }]
			]);
		} else { $k('body').hidden = act('toggle').hidden = false; }
	}
	function goBack() {
		writeMine({ ...readMine(), back: Date.now() });
		const q = new URLSearchParams({ village: String(gd.village?.id || ''), screen: 'place', mode: 'call', target: wrongTarget.id });
		const t = new URLSearchParams(location.search).get('t');
		if (t) { q.set('t', t); } // zastępstwo konta
		location.assign(`${location.origin}/game.php?${q}`);
	}
	const host = document.querySelector('#content_value');
	if (host) { host.prepend(panel); } else { model.form.before(panel); }
	start();
	if (panel.getBoundingClientRect().top < 0) { panel.scrollIntoView(); }
	if (!wrongTarget && pageOk()) { attempt(autoAdvance); }

	// Cel można zmienić bez przeładowania strony: okno przechodzi wtedy na plan nowego celu
	function followTarget() {
		const filled = filledHere;
		if (submitted) { stale = true; }   // wojska na tej stronie są sprzed wysłania
		attempt(() => {
			if (filled) { clearForm(); filledHere = false; if (!submitted && sameStored()) { saveState({ ...state, pending: null }); } }
			try { model = readTable(); } catch (e) { render(); throw e; }
			start();
			if (!wrongTarget) { msg(filled ? tx('Cel się zmienił, więc wyczyściłem wpisaną partię.', 'The target has changed, so the filled-in batch was cleared.') : '', true); }
		});
	}
	setInterval(() => {
		const now = formTarget()?.join('|');
		if (now && now !== model.key && !/^input[xy]$/.test(document.activeElement?.id || '')) { followTarget(); }
	}, 1000);
})();

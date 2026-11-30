/*
 * Planer obstaw v1.4.0
 *
 * Masowe wsparcie (Plac → Masowe wsparcie): planuje stałą obstawę z wielu wiosek tak, żeby
 * straty i czas odbudowy rozłożyły się równo, i wpisuje kolejne partie do formularza gry.
 * Na profilu wioski celu: uruchomienie przechodzi do masowego wsparcia z tym celem.
 *
 * Skrypt niczego nie wysyła i nie klika przycisku wysyłania. Każdą partię wysyłasz sam
 * przyciskiem gry „Wysyłanie wsparcia”. Czyta tylko wyświetloną stronę – bez zapytań do serwera.
 * Plan i postęp zapisuje w pamięci przeglądarki (localStorage), osobno dla świata, konta i celu.
 */
(function () {
	'use strict';

	const UNITS = ['spear', 'sword', 'archer', 'heavy', 'spy'];
	const DEF = ['spear', 'sword', 'archer', 'heavy'];
	const WEIGHT = { spear: 1, sword: 1, archer: 1, heavy: 4, spy: 0 };
	// Względny czas rekrutacji (build_time z konfiguracji świata, poziom 1, prędkość 1).
	// Koszary: piki, miecze, łuki. Stajnia: CK, zwiad. Budynki rekrutują równolegle.
	const BUILD = { spear: 1020, sword: 1500, archer: 1800, heavy: 3600, spy: 900 };
	const BUILDING = { spear: 'b', sword: 'b', archer: 'b', heavy: 's', spy: 's' };
	// Partie wg prędkości; zwiad idzie osobno.
	const SPEED_GROUPS = [['spear', 'archer'], ['sword'], ['heavy'], ['spy']];

	const zeros = () => ({ spear: 0, sword: 0, archer: 0, heavy: 0, spy: 0 });
	const deffOf = (s, w) => DEF.reduce((a, u) => a + (s[u] || 0) * (w[u] || 0), 0);
	// Czas odbudowy wioski = dłuższy z dwóch budynków (sekundy przy poziomie 1).
	const rebuildOf = s => Math.max(
		s.spear * BUILD.spear + s.sword * BUILD.sword + s.archer * BUILD.archer,
		s.heavy * BUILD.heavy + s.spy * BUILD.spy);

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
	function spread(villages, u, need, cost) {
		if (need <= 0) { return 0; }
		const b = cost === 'deff' ? 'd' : BUILDING[u];
		const unitCost = cost === 'deff' ? (WEIGHT[u] || 1) : BUILD[u];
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
	function rebalance(villages, cost) {
		const buckets = cost === 'deff' ? [['d', DEF]] : [['b', ['spear', 'sword', 'archer']], ['s', ['heavy']]];
		const unitCost = u => cost === 'deff' ? WEIGHT[u] : BUILD[u];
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
	 * o.mode 'packs': o.pack = jednostki w jednej paczce, o.packs = liczba paczek.
	 * o.mode 'deff' : o.deff = deff przeliczeniowy (wagi o.weights), skład jak w wioskach.
	 * Zwraca wyłącznie plan; niczego nie wysyła.
	 */
	function makePlan(rows, o) {
		const w = o.weights;
		const packMode = o.mode === 'packs';
		const used = DEF.filter(u => packMode ? (o.pack[u] > 0 || (o.fillShort && w[u] > 0)) : w[u] > 0);
		// already: jednostki z potwierdzonych partii poprzedniego planu (planowanie brakującej reszty)
		const already = o.already || zeros();
		const wantUnits = zeros();
		DEF.forEach(u => { wantUnits[u] = packMode ? Math.max(0, o.packs * (o.pack[u] || 0) - already[u]) : 0; });
		const wantDeff = packMode ? deffOf(wantUnits, w) : Math.max(0, o.deff - deffOf(already, w));
		const wantSpy = Math.max(0, (o.spy || 0) - already.spy);

		const all = rows.map(r => {
			const cap = capsOf(r, o);
			DEF.forEach(u => { if (!used.includes(u)) { cap[u] = 0; } });
			if (!wantSpy) { cap.spy = 0; }
			const capacity = deffOf(cap, w);
			const ts = DEF.filter(u => cap[u] > 0).map(u => r.times[u] ?? Infinity);
			return { ...r, cap, capacity, slowest: ts.length ? Math.max(...ts) : Infinity, send: zeros(), load: { b: 0, s: 0, d: 0 } };
		});

		// Wybór wiosek do deffa
		const floor = Math.max(o.minAvail || 0, o.minSend || 0);
		const eligible = wantDeff > 0 ? all.filter(v => v.capacity > 0 && v.capacity >= floor) : [];
		eligible.sort((a, b) => (STRATEGY[o.strategy] || STRATEGY.equal)(a, b) || a.dist - b.dist || String(a.id).localeCompare(String(b.id)));
		let k = Math.min(o.limit, eligible.length);
		if (o.minSend > 0) { k = Math.min(k, Math.max(1, Math.floor(wantDeff / o.minSend))); }
		const chosen = eligible.slice(0, k);
		const sumCap = u => chosen.reduce((a, v) => a + v.cap[u], 0);

		// Ile sztuk każdej jednostki (T_u)
		const target = zeros();
		const shortage = zeros();
		if (packMode) {
			for (const u of DEF) {
				const want = wantUnits[u];
				target[u] = Math.min(want, sumCap(u));
				shortage[u] = want - target[u];
			}
			let missing = DEF.reduce((a, u) => a + shortage[u] * w[u], 0);
			if (o.fillShort && missing > 0) {
				// Brak jednej jednostki uzupełniany innymi (wg przelicznika), proporcjonalnie do zapasu.
				const spare = DEF.map(u => w[u] > 0 ? (sumCap(u) - target[u]) * w[u] : 0);
				const extra = apportion(Math.min(missing, spare.reduce((a, b) => a + b, 0)), spare);
				DEF.forEach((u, i) => { const n = Math.floor(extra[i] / w[u] || 0); target[u] += n; missing -= n * w[u]; });
				for (const u of DEF.filter(x => w[x] > 0).sort((a, b) => w[a] - w[b])) {
					const n = Math.min(sumCap(u) - target[u], Math.floor(missing / w[u]));
					if (n > 0) { target[u] += n; missing -= n * w[u]; }
				}
			}
		} else {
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
		const cost = o.balance === 'deff' ? 'deff' : 'time';
		const holders = u => chosen.filter(v => v.cap[u] > 0).length;
		const order = DEF.filter(u => target[u] > 0)
			.sort((a, b) => holders(a) - holders(b) || target[b] / sumCap(b) - target[a] / sumCap(a));
		for (const u of order) { spread(chosen, u, target[u], cost); }
		rebalance(chosen, cost);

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
		for (let i = batches.length - 1; i >= 0; i--) { if (!batches[i].rows.length) { batches.splice(i, 1); } }
		const deff = deffOf(totals, w);
		return {
			rows: selected.map(v => ({ id: v.id, name: v.name, xy: v.xy, dist: v.dist, send: v.send })),
			batches, totals, deff, wantDeff, wantSpy, shortage,
			missingDeff: Math.max(0, wantDeff - deff),
			eligible: eligible.length, chosen: chosen.length
		};
	}

	// Największa możliwa liczba paczek przy obecnych ustawieniach (bez limitu min. z wioski).
	function maxPacks(rows, o) {
		const sums = zeros();
		const picked = rows.map(r => capsOf(r, o)).map(cap => ({ cap, d: deffOf(cap, o.weights) }))
			.filter(x => x.d > 0 && x.d >= (o.minAvail || 0)).sort((a, b) => b.d - a.d).slice(0, o.limit);
		picked.forEach(x => DEF.forEach(u => { sums[u] += x.cap[u]; }));
		const units = DEF.filter(u => o.pack[u] > 0);
		return units.length ? Math.min(...units.map(u => Math.floor(sums[u] / o.pack[u]))) : 0;
	}

	// Eksport czystej logiki do testów offline (Node); w grze ta gałąź się nie wykonuje.
	if (typeof module === 'object' && module.exports && typeof document === 'undefined') {
		module.exports = { makePlan, maxPacks, capsOf, apportion, rebuildOf, deffOf, UNITS, DEF, WEIGHT, BUILD, SPEED_GROUPS, zeros };
		return;
	}

	// ======================= Część przeglądarkowa (DOM) =======================
	const NS = 'po-planner-v1';
	const VERSION = '1.4.0';
	const PREF_KEY = 'planer-obstaw.settings.v1';
	const PLAN_PREFIX = 'planer-obstaw.plan.v3:';
	const PLAN_TTL_DAYS = 14;
	const LABEL = { spear: 'Piki', sword: 'Miecze', archer: 'Łuki', heavy: 'CK', spy: 'Zwiad' };
	const fmt = n => Number(n || 0).toLocaleString('pl-PL');
	// Odmiana: 1 wioska, 2–4 wioski, 5+ wiosek (12–14 wiosek); tak samo partia/paczka
	const plural = (n, one, few, many) => {
		const t = n % 100, u = n % 10;
		return `${fmt(n)} ${n === 1 ? one : u >= 2 && u <= 4 && (t < 12 || t > 14) ? few : many}`;
	};
	const vil = n => plural(n, 'wioska', 'wioski', 'wiosek');
	const gd = typeof game_data === 'object' && game_data ? game_data : {};

	const toast = (text, bad) => {
		if (typeof UI === 'object' && UI) {
			if (bad && UI.ErrorMessage) { UI.ErrorMessage(text, 5000); return; }
			if (!bad && UI.SuccessMessage) { UI.SuccessMessage(text, 3000); return; }
		}
		window.alert(text);
	};

	// Ochrona przed podwójnym uruchomieniem (np. dwuklik w pasku skrótów)
	const started = Date.now();
	if (window[NS + '_last'] && started - window[NS + '_last'] < 500) { return; }
	window[NS + '_last'] = started;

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
	function readTable() {
		const form = document.querySelector('#place_call_form');
		const table = form?.querySelector('#village_troup_list');
		if (!table) { throw Error('Otwórz Plac → Masowe wsparcie (albo uruchom skrypt na profilu wioski celu).'); }
		const x = form.querySelector('#inputx')?.value, y = form.querySelector('#inputy')?.value;
		if (!/^\d{1,3}$/.test(x || '') || !/^\d{1,3}$/.test(y || '')) { throw Error('Nie rozpoznano celu. Wybierz cel w grze.'); }
		const target = [+x, +y];
		const units = UNITS.filter(u => table.querySelector(`td[data-unit="${u}"][data-count]`));
		const rows = [];
		for (const tr of table.querySelectorAll('tr.call-village')) {
			const id = tr.id.match(/^call_village_(\d+)$/)?.[1];
			const cell = tr.querySelector('td');
			const name = (cell?.querySelector('a') || cell)?.textContent.trim().replace(/\s+/g, ' ') || '';
			const xy = coordOf(name);
			if (!id || !xy || (xy[0] === target[0] && xy[1] === target[1])) { continue; }
			const counts = zeros(), times = {};
			for (const u of units) {
				const td = tr.querySelector(`td[data-unit="${u}"][data-count]`);
				counts[u] = Math.max(0, parseInt(td?.dataset.count, 10) || 0);
				times[u] = durationMs(td?.title);
			}
			rows.push({ id, name, xy, dist: Math.hypot(xy[0] - target[0], xy[1] - target[1]), counts, times, tr });
		}
		return { form, table, target, rows, units };
	}

	// Profil wioski → natywne masowe wsparcie z tym celem (jedno przejście strony, nic nie wysyła).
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

	// Drugie kliknięcie skrótu przy otwartym panelu = główna akcja panelu
	const open = document.getElementById(NS);
	if (open) { if (typeof open.poShortcut === 'function') { open.poShortcut(); } return; }

	let model;
	try { model = readTable(); } catch (e) { toast(e.message, true); return; }

	// ---------- Zapis lokalny ----------
	const scope = gd.world && gd.player?.id
		? `${gd.world}:${gd.player.id}` + (String(gd.player.sitter || '0') === '0' ? '' : `:sitter:${gd.player.sitter}`)
		: null;
	const prefKey = scope ? `${PREF_KEY}:${scope}` : PREF_KEY;
	const planKey = () => scope ? `${PLAN_PREFIX}${scope}:${model.target.join('|')}` : null;
	const readJson = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } };
	// Stare plany tego skryptu (> 14 dni) są usuwane, żeby nie zapychać pamięci przeglądarki.
	function cleanupOldPlans() {
		try {
			const limit = Date.now() - PLAN_TTL_DAYS * 864e5;
			for (let i = localStorage.length - 1; i >= 0; i--) {
				const k = localStorage.key(i);
				if (!k || !k.startsWith(PLAN_PREFIX)) { continue; }
				const v = readJson(k);
				if (!v || !(v.updated > limit)) { localStorage.removeItem(k); }
			}
		} catch (_) { /* brak dostępu do pamięci – pomijamy */ }
	}
	cleanupOldPlans();

	// ---------- Stan ----------
	// state: { schema:3, target, created, updated, opts, plan:{batches:[{units,rows:[[id,sp,sw,ar,hv,spy]]}], totals, deff, wantDeff, wantSpy, shortage},
	//          done:[indeksy], pending:{batch, at, snap:{id:[stany jednostek partii przy wpisie]}} | null }
	let state = null;
	let storedRaw = null;
	let filledHere = false;   // partia wpisana na tej stronie (formularz jeszcze nie wysłany)
	let guardOff = false;
	let batchView = 0;

	function checkRevision() {
		const k = planKey();
		if (!k) { throw Error('Nie rozpoznano świata/konta – plan nie może być bezpiecznie zapisany.'); }
		if (localStorage.getItem(k) !== storedRaw) { throw Error('Plan zmieniono w innej karcie. Zamknij planer i uruchom go ponownie.'); }
	}
	function saveState(next) {
		checkRevision();
		const raw = next ? JSON.stringify({ ...next, updated: Date.now() }) : null;
		try {
			if (raw) { localStorage.setItem(planKey(), raw); } else { localStorage.removeItem(planKey()); }
		} catch (_) {
			throw Error('Pamięć przeglądarki jest pełna lub niedostępna – nie zapisano planu. Usuń stare plany albo zwolnij miejsce.');
		}
		storedRaw = raw;
		state = next ? JSON.parse(raw) : null;
	}
	const packRow = r => [r.id, ...UNITS.map(u => r.send[u])];
	const unpackRow = a => ({ id: String(a[0]), send: Object.fromEntries(UNITS.map((u, i) => [u, a[i + 1] || 0])) });
	const batchRows = b => b.rows.map(unpackRow);
	const batchSum = b => { const t = zeros(); batchRows(b).forEach(r => UNITS.forEach(u => { t[u] += r.send[u]; })); return t; };
	const batchName = b => { const s = batchSum(b); return UNITS.filter(u => s[u] > 0).map(u => LABEL[u]).join(' + '); };
	const sentTotals = () => {
		const t = zeros();
		if (state) { state.done.forEach(i => { const s = batchSum(state.plan.batches[i]); UNITS.forEach(u => { t[u] += s[u]; }); }); }
		return t;
	};
	const nextOpen = () => state ? state.plan.batches.findIndex((_, i) => !state.done.includes(i)) : -1;

	// ---------- Panel ----------
	const el = (tag, text, attrs) => {
		const n = document.createElement(tag);
		if (text != null) { n.textContent = text; }
		for (const [k, v] of Object.entries(attrs || {})) { n.setAttribute(k, v); }
		return n;
	};
	const panel = el('section', null, { id: NS, class: 'vis' });
	panel.append(el('style', `
		#${NS}{padding:10px;margin:8px 0;max-width:100%;box-sizing:border-box;background:#f4e4bc;color:#38280f}
		#${NS} *{box-sizing:border-box} #${NS} [hidden]{display:none!important}
		#${NS} .po-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:6px 0}
		#${NS} label.po-field{display:flex;flex-direction:column;gap:3px;min-width:0;font-weight:bold}
		#${NS} input:not([type=checkbox]),#${NS} select{width:100%;min-width:0;min-height:30px;padding:3px}
		#${NS} .po-row{display:flex;gap:4px} #${NS} .po-row input{flex:1}
		#${NS} .po-actions{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
		#${NS} .po-actions .btn{min-height:34px;white-space:normal;margin:0}
		#${NS} .po-main{font-weight:bold;min-height:40px!important}
		#${NS} label.btn{display:inline-flex;align-items:center;justify-content:center;cursor:pointer;min-height:34px;padding:2px 8px}
		#${NS} .po-scroll{max-width:100%;overflow:auto}
		#${NS} table{width:100%;border-collapse:collapse} #${NS} td,#${NS} th{padding:3px 4px;white-space:nowrap;text-align:right}
		#${NS} td:first-child,#${NS} th:first-child{text-align:left}
		#${NS} .po-note{font-size:12px;line-height:1.4;margin:4px 0}
		#${NS} .po-warn{color:#9d1e16;font-weight:bold} #${NS} .po-ok{color:#245b20;font-weight:bold}
		#${NS} .po-box{border:1px solid #c1a264;background:#fff5da;padding:8px;margin:8px 0}
		#${NS} h3{margin:0 0 4px} #${NS} details>summary{cursor:pointer;font-weight:bold;margin:6px 0;min-height:28px}
		#${NS} .po-sec{font-weight:bold;margin:12px 0 2px;padding-bottom:2px;border-bottom:1px solid #c1a264}
		#${NS} .po-hint{display:block;font-weight:normal;font-size:11px;line-height:1.35;color:#6b5434;margin:2px 0}
		#${NS} .po-check{margin:4px 0} #${NS} td input[type=number]{max-width:90px}
		@media(max-width:560px){#${NS} .po-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
			#${NS} input,#${NS} select{font-size:16px} #${NS} .po-actions .btn{flex:1 1 45%}}
	`));
	panel.append(el('h3', `Planer obstaw • v${VERSION}`));
	const header = el('p', '', { class: 'po-ok' });
	const avail = el('p', '', { class: 'po-note' });
	panel.append(header, avail);
	function showHeader() {
		header.textContent = `Cel: ${model.target.join('|')} • Wiosek na stronie: ${model.rows.length}`;
		const t = zeros();
		model.rows.forEach(r => model.units.forEach(u => { t[u] += r.counts[u]; }));
		avail.textContent = 'W wioskach na stronie: ' + model.units.map(u => `${LABEL[u]} ${fmt(t[u])}`).join(' • ');
	}
	showHeader();

	// Na wierzchu tylko to, co zmienia się przy każdej obstawie; reszta w „Więcej ustawień”.
	const mainBox = el('div');
	const grid = el('div', null, { class: 'po-grid' });
	const modeInfo = el('p', '', { class: 'po-note' });
	mainBox.append(grid, modeInfo);
	const settingsBox = el('details');
	settingsBox.append(el('summary', 'Więcej ustawień'));
	panel.append(mainBox, settingsBox);
	const section = (title, hint) => {
		settingsBox.append(el('div', title, { class: 'po-sec' }));
		if (hint) { settingsBox.append(el('p', hint, { class: 'po-hint' })); }
		const g = el('div', null, { class: 'po-grid' });
		settingsBox.append(g);
		return g;
	};
	const fields = {};
	function field(key, label, type, value, options, parent, hint) {
		const wrap = el('label', label, { class: 'po-field' });
		let input;
		if (type === 'select') {
			input = el('select');
			options.forEach(([v, l]) => input.append(el('option', l, { value: v })));
		} else {
			input = el('input', null, { type });
			if (type === 'number') { input.min = '0'; input.step = '1'; }
		}
		input.value = value;
		input.setAttribute('aria-label', label);
		wrap.append(input);
		if (hint) { wrap.append(el('span', hint, { class: 'po-hint' })); }
		(parent || grid).append(wrap);
		fields[key] = input;
		return wrap;
	}
	// Wartości domyślne (także dla „Przywróć domyślne”)
	// Wartości domyślne (także dla „Przywróć domyślne”). Zapis jak w rozkazach plemienia:
	// „1 paczka = 100 jednostek, CK liczymy jako 4, na każdą paczkę 2 zwiadu”.
	const DEFAULTS = { inputMode: 'packs', packs: 30, packSize: 100, spyPer: 2, deff: 3000, spy: 60, limit: 500, minPacks: 1, maxPct: 100, strategy: 'equal', after: '', before: '' };

	// Na wierzchu – liczby z rozkazu: paczki (liczba × wielkość + zwiad na paczkę) albo wprost jednostki
	const modeWrap = field('inputMode', 'Podaj jako', 'select', DEFAULTS.inputMode, [['packs', 'Paczki'], ['units', 'Jednostki']]);
	const packsWrap = field('packs', 'Liczba paczek', 'number', DEFAULTS.packs);
	const sizeWrap = field('packSize', 'Paczka (jednostek)', 'number', DEFAULTS.packSize);
	const spyPerWrap = field('spyPer', 'Zwiadu na paczkę', 'number', DEFAULTS.spyPer);
	const deffWrap = field('deff', 'Jednostek deffa', 'number', DEFAULTS.deff);
	const spyWrap = field('spy', 'Zwiadowcy', 'number', DEFAULTS.spy);
	const maxBtn = el('button', 'Maks.', { type: 'button', class: 'btn', title: 'Wpisz tyle, ile mogą oddać wioski na stronie' });
	const rowFor = key => { const r = el('div', null, { class: 'po-row' }); fields[key].replaceWith(r); r.append(fields[key]); return r; };
	const packsRow = rowFor('packs'), deffRow = rowFor('deff');
	modeWrap.style.gridColumn = '1 / -1'; // wybór w osobnym wierszu, pola pod nim
	packsRow.append(maxBtn);

	// Więcej ustawień
	const gVil = section('Wioski');
	field('limit', 'Maks. wiosek', 'number', DEFAULTS.limit, null, gVil, 'Najwięcej wiosek, które wyślą wsparcie.');
	field('minPacks', 'Min. paczek z wioski', 'number', DEFAULTS.minPacks, null, gVil, 'Ogranicza liczbę wiosek: 30 paczek / 1 = najwyżej 30 wiosek. 0 = bez tego.');
	field('maxPct', 'Maks. % wojsk z wioski', 'number', DEFAULTS.maxPct, null, gVil, '100 = może oddać wszystko ponad „Zostaw w wiosce”.');
	field('strategy', 'Które wioski', 'select', DEFAULTS.strategy, [['equal', 'Najwięcej wojsk'], ['near', 'Najbliższe'], ['far', 'Najdalsze'], ['fast', 'Najszybsze'], ['least', 'Najmniej wojsk']], gVil,
		'Które wysłać, gdy wiosek jest za dużo. Gdy jest mało, wysyłają wszystkie.');
	const gTime = section('Czas dotarcia', 'Opcjonalnie. Puste pola = bez ograniczeń. Czas serwera.');
	field('after', 'Najwcześniej', 'datetime-local', '', null, gTime);
	field('before', 'Najpóźniej', 'datetime-local', '', null, gTime);

	settingsBox.append(el('div', 'Jednostki', { class: 'po-sec' }));
	const ut = el('table', null, { class: 'vis' });
	const utWrap = el('div', null, { class: 'po-scroll' });
	utWrap.append(ut);
	settingsBox.append(utWrap);
	settingsBox.append(el('p', 'Liczy się jako: ile deffa daje jedna sztuka (CK = 4). Zostaw w wiosce: tyle sztuk nie wyjdzie z żadnej wioski.', { class: 'po-hint' }));
	const uh = el('tr');
	['Jednostka', 'Wysyłaj', 'Liczy się jako', 'Zostaw w wiosce'].forEach(t => uh.append(el('th', t)));
	ut.append(uh);
	const uf = {};
	for (const u of model.units) {
		const tr = el('tr');
		tr.append(el('td', LABEL[u]));
		const en = el('input', null, { type: 'checkbox', 'aria-label': `${LABEL[u]} – wysyłaj` }); en.checked = true;
		const wt = el('input', null, { type: 'number', min: '0', max: '100', step: '1', 'aria-label': `${LABEL[u]} – liczy się jako` }); wt.value = WEIGHT[u];
		const re = el('input', null, { type: 'number', min: '0', step: '1', 'aria-label': `${LABEL[u]} – zostaw w wiosce` }); re.value = 0;
		const cells = [en, wt, re].map(i => { const td = el('td'); td.append(i); return td; });
		if (u === 'spy') { cells[1].replaceChildren(el('span', '—')); } // zwiad nie liczy się do deffa
		tr.append(...cells);
		ut.append(tr);
		uf[u] = { en, wt, re };
	}

	settingsBox.append(el('div', 'Wysyłanie', { class: 'po-sec' }));
	const checks = el('div', null, { class: 'po-note' });
	const check = (label, on, hint) => {
		const box = el('input', null, { type: 'checkbox' }); box.checked = on;
		const l = el('label'); l.append(box, document.createTextNode(' ' + label));
		const wrap = el('div', null, { class: 'po-check' });
		wrap.append(l);
		if (hint) { wrap.append(el('div', hint, { class: 'po-hint' })); }
		checks.append(wrap);
		return box;
	};
	const split = check('Osobne partie według prędkości', true, 'Piki + łuki, miecze, CK i zwiad idą osobno, każda partia w swoim tempie. Wyłączone: jeden rozkaz w tempie najwolniejszej jednostki.');
	// „Wpisz partię” sam zaznacza natywne „Wybierz wszystkie” (pole wyboru wiosek, nigdy przycisk wysyłania).
	const autoAll = { checked: true };
	settingsBox.append(checks);
	settingsBox.append(el('div', 'Strona', { class: 'po-sec' }));
	settingsBox.append(el('p', 'Plan obejmuje tylko wioski widoczne na tej stronie. Ustaw 1000 wiosek na stronę; przy większej liczbie wybierz w grze grupę.', { class: 'po-hint' }));
	const sizeRow = el('div', null, { class: 'po-actions' });
	settingsBox.append(sizeRow);

	const actions = el('div', null, { class: 'po-actions' });
	const askBox = el('div', null, { class: 'po-box', hidden: '' });
	const status = el('p', 'Ustaw parametry i opracuj plan.', { class: 'po-note', 'aria-live': 'polite' });
	const output = el('div');
	panel.append(actions, askBox, status, output);

	const msg = (text, bad) => { status.textContent = text; status.className = bad ? 'po-note po-warn' : 'po-note po-ok'; };
	const button = (parent, label, fn, cls) => {
		const b = el('button', label, { type: 'button', class: 'btn' + (cls ? ' ' + cls : '') });
		b.addEventListener('click', () => { try { fn(); } catch (e) { msg(e.message || String(e), true); } });
		parent.append(b);
		return b;
	};
	// Pytanie w panelu zamiast okna confirm() (w aplikacji na Androida okna JS bywają blokowane)
	function ask(text, choices) {
		askBox.replaceChildren(el('p', text, { class: 'po-warn' }));
		const row = el('div', null, { class: 'po-actions' });
		for (const [label, fn] of choices) {
			button(row, label, () => { askBox.hidden = true; askBox.replaceChildren(); if (fn) { fn(); } });
		}
		askBox.append(row);
		askBox.hidden = false;
	}

	// ---------- Ustawienia: zapis/odczyt ----------
	const FIELD_KEYS = ['inputMode', 'packs', 'packSize', 'spyPer', 'deff', 'spy', 'limit', 'minPacks', 'maxPct', 'strategy'];
	function savePrefs() {
		const saved = {
			v: 6,
			fields: Object.fromEntries(FIELD_KEYS.map(k => [k, fields[k].value])),
			split: split.checked, autoAll: autoAll.checked,
			units: Object.fromEntries(model.units.map(u => [u, { enabled: uf[u].en.checked, weight: uf[u].wt.value, reserve: uf[u].re.value }]))
		};
		try { localStorage.setItem(prefKey, JSON.stringify(saved)); return true; } catch (_) { return false; }
	}
	(function loadPrefs() {
		const s = readJson(prefKey);
		if (!s) { return; }
		const f = { ...(s.fields || {}) };
		if ((s.v || 0) < 6) {
			// Starsze wersje: deff łącznie albo paczki o innej wielkości → paczki po 100, zwiad 2 na paczkę
			const size = Number(f.packSize) > 0 ? Number(f.packSize) : 100;
			const deff = f.mode === 'packs' && s.v !== 2 ? Number(f.packs) * size : Number(f.deff);
			f.packSize = String(size);
			if (deff > 0) { f.packs = String(Math.round(deff / size)); }
			if (Number(f.minSend) >= 0 && f.minSend !== '' && f.minSend != null) { f.minPacks = String(Math.round(Number(f.minSend) / size)); }
			delete f.spy; delete f.deff;
		}
		for (const k of FIELD_KEYS) { if (f[k] != null && f[k] !== '' && [...(fields[k].options || [{ value: f[k] }])].some(o => o.value === String(f[k]))) { fields[k].value = String(f[k]); } }
		if (typeof s.split === 'boolean') { split.checked = s.split; }
		for (const u of model.units) {
			const v = s.units?.[u];
			if (!v) { continue; }
			uf[u].en.checked = !!v.enabled;
			if (u !== 'spy' && v.weight != null) { uf[u].wt.value = v.weight; }
			uf[u].re.value = v.reserve;
		}
	})();

	function updateModeInfo() {
		const packs = fields.inputMode.value !== 'units';
		packsWrap.hidden = sizeWrap.hidden = spyPerWrap.hidden = !packs;
		deffWrap.hidden = spyWrap.hidden = packs;
		const host = packs ? packsRow : deffRow;
		if (maxBtn.parentElement !== host) { host.append(maxBtn); } // nie przestawiać w trakcie dotknięcia
		const ck = uf.heavy ? uf.heavy.wt.value : 4;
		if (packs) {
			const n = Number(fields.packs.value) || 0, size = Number(fields.packSize.value) || 0, spy = Number(fields.spyPer.value) || 0;
			modeInfo.textContent = `${fmt(n)} paczek × ${fmt(size)} = ${fmt(n * size)} jednostek deffa (CK liczy się jako ${ck})` +
				(spy ? ` + ${fmt(n * spy)} zwiadu` : '') + '. Skład z wojsk dostępnych w wioskach.';
		} else {
			const d = Number(fields.deff.value) || 0, spy = Number(fields.spy.value) || 0;
			modeInfo.textContent = `${fmt(d)} jednostek deffa (CK liczy się jako ${ck})` + (spy ? ` + ${fmt(spy)} zwiadu` : '') + '. Skład z wojsk dostępnych w wioskach.';
		}
	}
	updateModeInfo();

	panel.addEventListener('input', e => { if (e.target.matches('input')) { updateModeInfo(); } });
	panel.addEventListener('change', e => {
		if (!settingsBox.contains(e.target) && !mainBox.contains(e.target)) { return; }
		updateModeInfo();
		if (!savePrefs()) { msg('Nie udało się zapisać ustawień w przeglądarce.', true); }
	});

	function integer(input, name, max) {
		const raw = String(input.value).trim(), v = Number(raw);
		if (!raw || !Number.isSafeInteger(v) || v < 0 || v > (max || 1e9)) { throw Error('Nieprawidłowa wartość: ' + name); }
		return v;
	}
	function readOptions() {
		const t = serverNow();
		if (t == null) { throw Error('Nie odczytałem czasu serwera.'); }
		const after = fields.after.value ? new Date(fields.after.value).getTime() : null;
		const before = fields.before.value ? new Date(fields.before.value).getTime() : null;
		if ((before != null && (!Number.isFinite(before) || before < t)) || (after != null && !Number.isFinite(after)) || (before != null && after != null && after > before)) {
			throw Error('Nieprawidłowy zakres dotarcia.');
		}
		const o = {
			now: t, after, before,
			mode: 'deff',
			inputMode: fields.inputMode.value === 'units' ? 'units' : 'packs',
			packs: integer(fields.packs, 'liczba paczek', 100000),
			packSize: integer(fields.packSize, 'paczka (jednostek)', 100000),
			spyPer: integer(fields.spyPer, 'zwiadu na paczkę', 10000),
			limit: integer(fields.limit, 'maks. wiosek', 1000),
			minPacks: integer(fields.minPacks, 'min. paczek z wioski', 100000),
			maxPct: integer(fields.maxPct, 'maks. % wojsk', 100),
			minAvail: 0,
			// Podział zawsze wg kosztu rekrutacji: miecz/łuk drożej niż pika, CK w stajni
			strategy: fields.strategy.value, balance: 'time',
			split: split.checked,
			weights: { ...WEIGHT }, reserve: zeros(), enabled: {}
		};
		for (const u of model.units) {
			o.enabled[u] = uf[u].en.checked;
			if (u !== 'spy') { o.weights[u] = integer(uf[u].wt, LABEL[u] + ' – liczy się jako', 100); }
			o.reserve[u] = integer(uf[u].re, LABEL[u] + ' – zostaw w wiosce');
		}
		if (!o.limit) { throw Error('Maks. wiosek musi być większe od 0.'); }
		if (!o.maxPct) { throw Error('Maks. % wojsk musi być większe od 0.'); }
		if (!o.packSize) { throw Error('Paczka musi mieć więcej niż 0 jednostek.'); }
		if (o.inputMode === 'units') {
			o.deff = integer(fields.deff, 'jednostek deffa');
			o.spy = integer(fields.spy, 'zwiadowcy');
		} else {
			o.deff = o.packs * o.packSize;
			o.spy = o.packs * o.spyPer;
		}
		o.minSend = o.minPacks * o.packSize;
		if (!o.deff && !o.spy) { throw Error(o.inputMode === 'units' ? 'Podaj liczbę jednostek deffa.' : 'Podaj liczbę paczek.'); }
		return o;
	}

	// ---------- Formularz gry ----------
	const rowOf = id => document.getElementById('call_village_' + id);
	const selector = id => rowOf(id)?.querySelector('.troop-request-selector');
	const inputOf = (id, u) => rowOf(id)?.querySelector('input.call-unit-box-' + u);
	const allBox = () => model.table.querySelector('#place_call_select_all');

	// Zgodność formularza z partią: każde aktywne pole = plan (0 dla reszty).
	function formDiff(batch) {
		const want = new Map(batchRows(batch).map(r => [r.id, r.send]));
		const diffs = [];
		for (const input of model.form.querySelectorAll('input.call-unit-box')) {
			if (input.disabled) { continue; }
			const id = input.closest('tr.call-village')?.id.replace('call_village_', '');
			const u = input.closest('td[data-unit]')?.dataset.unit;
			const expected = want.get(id)?.[u] || 0;
			if ((Number(input.value) || 0) !== expected) { diffs.push({ id, u, expected, value: input.value }); }
		}
		for (const [id, send] of want) {
			for (const u of UNITS) {
				if (send[u] > 0 && (!inputOf(id, u) || inputOf(id, u).disabled)) { diffs.push({ id, u, expected: send[u], value: 'nieaktywne' }); }
			}
		}
		return diffs;
	}

	// confirmPrev: jednocześnie potwierdź poprzednią partię (tylko gdy wpis się uda)
	function fillBatch(index, confirmPrev) {
		checkRevision();
		const batch = state.plan.batches[index];
		const fresh = readTable();
		if (fresh.target.join('|') !== state.target) { throw Error('Cel w formularzu jest inny niż w planie. Wybierz ten sam cel albo opracuj nowy plan.'); }
		model = fresh;
		const t = serverNow();
		const o = state.opts;
		const live = new Map(fresh.rows.map(r => [r.id, r]));
		const rows = batchRows(batch);

		// Sprawdzenie przed dotknięciem formularza (bez zmian na stronie, jeśli coś się nie zgadza)
		const missing = rows.filter(r => !live.has(r.id));
		if (missing.length) { throw Error(`Na stronie brakuje ${vil(missing.length)} z planu (inna grupa/strona?). Pierwsza: ${missing[0].id}.`); }
		for (const r of rows) {
			const v = live.get(r.id);
			for (const u of UNITS) {
				const n = r.send[u];
				if (!n) { continue; }
				if (n > Math.max(0, v.counts[u] - (o.reserve[u] || 0))) { throw Error(`Za mało wojsk: ${v.name} – ${LABEL[u]} (plan ${n}, jest ${v.counts[u]}). Opracuj plan ponownie (brakującą resztę).`); }
				const tm = v.times[u];
				if ((o.before != null || o.after != null) && tm == null) { throw Error('Brak czasu dotarcia: ' + v.name); }
				if ((o.before != null && t + tm > o.before) || (o.after != null && t + tm < o.after)) { throw Error('Okno dotarcia już się nie zgadza. Opracuj plan ponownie.'); }
			}
		}
		const unchecked = rows.filter(r => !selector(r.id)?.checked);
		if (unchecked.length) {
			const all = allBox();
			if (autoAll.checked && all && !all.disabled && !all.checked) {
				all.click(); // opcja gracza: natywne pole „Wybierz wszystkie”, nigdy przycisk wysyłania
				if (rows.some(r => !selector(r.id)?.checked)) { throw Error('Gra jeszcze nie zaznaczyła wiosek. Kliknij ponownie.'); }
			} else {
				throw Error('Najpierw zaznacz w grze „Wybierz wszystkie” (przycisk All w panelu albo pole w nagłówku tabeli).');
			}
		}
		const updates = [];
		const want = new Map(rows.map(r => [r.id, r.send]));
		for (const r of rows) {
			for (const u of UNITS) {
				if (!r.send[u]) { continue; }
				const input = inputOf(r.id, u);
				if (!input || input.disabled || input.readOnly) {
					throw Error(`Pole ${LABEL[u]} jest nieaktywne (${live.get(r.id).name}). Zaznacz kolumnę „${LABEL[u]}” w nagłówku tabeli gry.`);
				}
				if (r.send[u] > Number(input.max || Infinity)) { throw Error(`Za mało wojsk: ${live.get(r.id).name} – ${LABEL[u]}.`); }
				updates.push([input, r.send[u]]);
			}
		}
		// Pozostałe aktywne pola (także topory, LK, tarany, rycerz, szlachta) – na zero
		for (const input of model.form.querySelectorAll('input.call-unit-box')) {
			if (input.disabled || !(Number(input.value) || String(input.value).trim())) { continue; }
			const id = input.closest('tr.call-village')?.id.replace('call_village_', '');
			const u = input.closest('td[data-unit]')?.dataset.unit;
			if (!(want.get(id)?.[u] > 0)) {
				if (input.readOnly) { throw Error('Nie można wyzerować pola tylko do odczytu.'); }
				updates.push([input, 0]);
			}
		}
		// Zapis „partia wpisana” przed zmianą formularza; migawka stanów do późniejszej kontroli wysłania
		const snap = {};
		rows.forEach(r => { snap[r.id] = UNITS.map(u => live.get(r.id).counts[u]); });
		const done = confirmPrev && state.pending ? [...state.done, state.pending.batch] : state.done;
		saveState({ ...state, done, pending: { batch: index, at: Date.now(), snap } });
		for (const [input, n] of updates) {
			if (Number(input.value) === n && String(input.value).trim() !== '') { continue; }
			input.value = String(n);
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		}
		filledHere = true;
		guardOff = false;
		const diff = formDiff(batch);
		render();
		if (diff.length) { throw Error(`Gra zmieniła ${diff.length} pól formularza. NIE WYSYŁAJ – kliknij „Wpisz ponownie”.`); }
		const sum = batchSum(batch);
		msg(`Wpisano partię ${index + 1} (${batchName(batch)}): ${vil(rows.length)}, ${UNITS.filter(u => sum[u]).map(u => `${LABEL[u]} ${fmt(sum[u])}`).join(', ')}. Sprawdź i wyślij przyciskiem gry „Wysyłanie wsparcia”.`);
		// Przewinięcie do formularza gry (tam jest „Wysyłanie wsparcia”) – tylko przewinięcie strony,
		// bez ustawiania fokusu na przycisku i bez klikania.
		try { model.form.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) { /* stare przeglądarki */ }
		// Kontrola po chwili: gdyby gra asynchronicznie nadpisała pola
		setTimeout(() => { if (filledHere && askBox.hidden && state?.pending && formDiff(batch).length) { msg('Gra zmieniła formularz po wpisaniu. NIE WYSYŁAJ – kliknij „Wpisz ponownie”.', true); } }, 400);
	}

	// Strażnik: przy wysyłaniu sprawdza, czy formularz nadal odpowiada wpisanej partii.
	// Niczego nie klika ani nie wysyła – tylko zatrzymuje wysłanie, gdy formularz różni się od planu.
	function guard(e) {
		if (!filledHere || guardOff || !state?.pending) { return; }
		const btn = e.type === 'click' ? e.target.closest('input[type=submit],button[type=submit],#place_call_form_submit') : null;
		if (e.type === 'click' && (!btn || btn.classList.contains('evt-button-fill'))) { return; }
		const diff = formDiff(state.plan.batches[state.pending.batch]);
		if (!diff.length) { return; }
		e.preventDefault();
		e.stopImmediatePropagation();
		e.stopPropagation();
		msg(`Zatrzymano wysłanie: formularz różni się od partii ${state.pending.batch + 1} w ${diff.length} polach (np. po ponownym kliknięciu „Wybierz wszystkie”).`, true);
		ask('Formularz nie zgadza się z planem. Co zrobić?', [
			['Wpisz partię ponownie', () => { const i = state.pending.batch; resetPending(false); fillBatch(i); }],
			['Wyślę ręcznie bez kontroli', () => { guardOff = true; msg('Kontrola wyłączona dla tej partii. Wyślij przyciskiem gry.'); }],
			['Anuluj', null]
		]);
	}
	model.form.addEventListener('submit', guard, true);
	model.form.addEventListener('click', guard, true);

	function resetPending(keepMsg) {
		checkRevision();
		saveState({ ...state, pending: null });
		filledHere = false;
		if (!keepMsg) { msg('Odblokowano partię.'); }
	}
	function confirmSent() {
		checkRevision();
		const i = state.pending.batch;
		saveState({ ...state, done: [...state.done, i], pending: null });
		filledHere = false;
		return i;
	}

	// Dowód z tabeli: o ile spadły stany wiosek z partii od chwili wpisu (rekrutacja i powroty mogą zawyżać stany).
	function evidence() {
		const p = state.pending;
		const batch = state.plan.batches[p.batch];
		const live = new Map(model.rows.map(r => [r.id, r]));
		let planned = 0, dropped = 0, seen = 0;
		for (const r of batchRows(batch)) {
			const v = live.get(r.id);
			const before = p.snap?.[r.id];
			if (!v || !before) { continue; }
			seen++;
			UNITS.forEach((u, k) => { if (r.send[u]) { planned += r.send[u]; dropped += Math.min(r.send[u], Math.max(0, before[k] - v.counts[u])); } });
		}
		return { planned, dropped, seen, total: batch.rows.length };
	}

	// ---------- Widok planu ----------
	const arrivalText = (r, live) => {
		const ts = UNITS.filter(u => r.send[u] > 0).map(u => live?.times[u]);
		if (!live || ts.some(t => t == null)) { return '—'; }
		const t = (serverNow() || state.opts.now) + Math.max(...ts);
		return new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
	};
	function render() {
		output.replaceChildren();
		delBtn.hidden = !state;
		if (!state) { return; }
		const p = state.plan, o = state.opts;
		const sent = sentTotals();
		const short = UNITS.filter(u => p.shortage[u] > 0);
		const size = o.packSize || 100;
		const missing = Math.max(0, p.wantDeff - p.deff);
		const bad = missing > 0 || short.length > 0;
		const head = o.inputMode === 'units' ? `${fmt(p.deff)} z ${fmt(p.wantDeff)} jednostek deffa` : `${fmt(Math.floor(p.deff / size))} z ${fmt(Math.round(p.wantDeff / size))} paczek (${fmt(p.deff)} deffa)`;
		output.append(el('p', `Plan: ${head} • ${UNITS.filter(u => p.totals[u]).map(u => `${LABEL[u]} ${fmt(p.totals[u])}`).join(' • ')}`, { class: bad ? 'po-warn' : 'po-ok' }));
		if (bad) {
			output.append(el('p', 'Brakuje: ' + [missing ? `${fmt(missing)} deffa` : '', ...short.map(u => `${LABEL[u]} ${fmt(p.shortage[u])}`)].filter(Boolean).join(', ') +
				'. Wiosek na stronie nie starcza – zmniejsz liczbę paczek („Maks.”) albo limity w „Więcej ustawień”.', { class: 'po-warn' }));
		}
		if (p.stats) { output.append(el('p', `Wiosek: ${p.stats.villages} • z jednej wioski: ${fmt(p.stats.minDeff)}–${fmt(p.stats.maxDeff)} deffa • najbardziej obciążona wioska: ${p.stats.ratio}× średniej (miecze i łuki liczone drożej niż piki, CK w stajni).`, { class: 'po-note' })); }
		const ageH = (Date.now() - state.created) / 36e5;
		if (ageH > 24) { output.append(el('p', `Plan sprzed ${Math.floor(ageH)} h. Wpis sprawdza aktualne stany wojsk.`, { class: 'po-note' })); }
		const list = el('div', null, { class: 'po-note' });
		p.batches.forEach((b, i) => {
			const mark = state.done.includes(i) ? '✓' : state.pending?.batch === i ? '…' : '○';
			const s = batchSum(b);
			list.append(el('div', `${mark} ${i + 1}. ${batchName(b)} – ${vil(b.rows.length)} (${UNITS.filter(u => s[u]).map(u => `${LABEL[u]} ${fmt(s[u])}`).join(', ')})${state.done.includes(i) ? ' – potwierdzona' : state.pending?.batch === i ? ' – wpisana, czeka na potwierdzenie' : ''}`));
		});
		output.append(list);
		if (UNITS.some(u => sent[u])) { output.append(el('p', 'Potwierdzone jako wysłane: ' + UNITS.filter(u => sent[u]).map(u => `${LABEL[u]} ${fmt(sent[u])}`).join(', '), { class: 'po-note' })); }

		const box = el('div', null, { class: 'po-box' });
		output.append(box);
		const btns = el('div', null, { class: 'po-actions' });
		const live = new Map(model.rows.map(r => [r.id, r]));

		if (state.pending) {
			const i = state.pending.batch;
			const next = p.batches.findIndex((_, j) => j !== i && !state.done.includes(j));
			if (filledHere) {
				box.append(el('p', `Partia ${i + 1} wpisana. Sprawdź formularz i wyślij przyciskiem gry „Wysyłanie wsparcia”.`, { class: 'po-ok' }));
				button(btns, 'Wpisz ponownie', () => { resetPending(true); fillBatch(i); });
				button(btns, 'Cofnij wpis (nie wysyłam)', () => { resetPending(); render(); });
			} else {
				const ev = evidence();
				const pct = ev.planned ? Math.round(100 * ev.dropped / ev.planned) : 0;
				box.append(el('p', `Partia ${i + 1} (${batchName(p.batches[i])}) była wpisana. Czy ją wysłałeś?`, { class: 'po-warn' }));
				box.append(el('p', ev.seen
					? `Od wpisu w tych wioskach ubyło ${fmt(ev.dropped)} z ${fmt(ev.planned)} wpisanych jednostek (${pct}%)${ev.seen < ev.total ? `; nie widać ${ev.total - ev.seen} wiosek` : ''}. Rekrutacja i powroty mogą zaniżać ten wynik – w razie wątpliwości sprawdź Przegląd → Rozkazy.`
					: 'Wiosek z tej partii nie ma na stronie – sprawdź wysłanie w Przegląd → Rozkazy.', { class: 'po-note' }));
				if (next >= 0) {
					button(btns, `Wysłana – wpisz partię ${next + 1}`, () => fillBatch(next, true), 'po-main');
				}
				button(btns, next >= 0 ? 'Wysłana – tylko potwierdź' : 'Wysłana – potwierdź', () => { confirmSent(); render(); msg('Potwierdzono wysłanie partii.'); }, next >= 0 ? '' : 'po-main');
				button(btns, 'Nie wysłana – wpisz ponownie', () => { resetPending(true); fillBatch(i); });
			}
			addAllLabel(btns);
			box.append(btns);
			return;
		}
		const open = nextOpen();
		if (open < 0) {
			box.append(el('p', 'Wszystkie partie potwierdzone. Plan zakończony.', { class: 'po-ok' }));
			if (state.done.length) { button(btns, 'Cofnij ostatnie potwierdzenie', undoLast); }
			box.append(btns);
			return;
		}
		if (!p.batches[batchView] || state.done.includes(batchView)) { batchView = open; }
		const b = p.batches[batchView];
		if (p.batches.length > 1) {
			const pick = el('select');
			p.batches.forEach((x, j) => pick.append(el('option', `${j + 1}. ${batchName(x)} (${vil(x.rows.length)})${state.done.includes(j) ? ' ✓' : ''}`, { value: String(j) })));
			pick.value = String(batchView);
			pick.addEventListener('change', () => { batchView = Number(pick.value); render(); });
			const l = el('label', 'Partia: ', { class: 'po-field' }); l.append(pick); box.append(l);
		}
		addAllLabel(btns);
		button(btns, `Wpisz partię ${batchView + 1}`, () => fillBatch(batchView), 'po-main');
		button(btns, 'Lista do skopiowania', () => {
			const t = el('textarea', null, { readonly: '', rows: '8' });
			t.style.width = '100%';
			t.value = `Cel: ${state.target}\nPartia ${batchView + 1}: ${batchName(b)}\n` + batchRows(b).map(r => {
				const v = live.get(r.id);
				return `${v ? v.xy.join('|') : r.id} | ${UNITS.filter(u => r.send[u]).map(u => `${LABEL[u]}: ${r.send[u]}`).join(', ')}`;
			}).join('\n');
			box.querySelector('textarea')?.remove();
			box.append(t);
		});
		if (state.done.length) { button(btns, 'Cofnij ostatnie potwierdzenie', undoLast); }
		box.append(btns);
		box.append(el('p', (autoAll.checked
			? 'Kolejność: 1) „Wpisz partię” (zaznacza też „Wybierz wszystkie”), 2) przycisk gry „Wysyłanie wsparcia”.'
			: 'Kolejność: 1) „Wybierz wszystkie” (All), 2) „Wpisz partię”, 3) przycisk gry „Wysyłanie wsparcia”.') +
			' Pozostałe aktywne pola są zerowane, także jednostki ofensywne, rycerz i szlachta.', { class: 'po-note' }));
		const det = el('details');
		det.append(el('summary', `Rozkład partii (${vil(b.rows.length)})`));
		const tbl = el('table', null, { class: 'vis' });
		const hr = el('tr');
		['Wioska', 'Odl.', ...b.units.map(u => LABEL[u]), 'Dotarcie*'].forEach(s => hr.append(el('th', s)));
		tbl.append(hr);
		const sum = zeros();
		batchRows(b).forEach(r => {
			const v = live.get(r.id);
			const tr = el('tr');
			tr.append(el('td', v ? v.name : `(brak na stronie: ${r.id})`), el('td', v ? v.dist.toFixed(1) : '—'));
			b.units.forEach(u => { tr.append(el('td', fmt(r.send[u]))); sum[u] += r.send[u]; });
			tr.append(el('td', arrivalText(r, v)));
			tbl.append(tr);
		});
		const tot = el('tr');
		tot.append(el('th', 'Razem'), el('th', ''));
		b.units.forEach(u => tot.append(el('th', fmt(sum[u]))));
		tot.append(el('th', ''));
		tbl.append(tot);
		const sc = el('div', null, { class: 'po-scroll' });
		sc.append(tbl);
		det.append(sc, el('p', '* Przy wysłaniu teraz. Zawsze sprawdź w grze.', { class: 'po-note' }));
		box.append(det);
	}

	// Etykieta połączona z natywnym polem „Wybierz wszystkie”: kliknięcie w nią to kliknięcie gracza
	// w pole gry (zachowanie HTML <label for>), skrypt sam niczego nie zaznacza.
	function addAllLabel(parent) {
		if (autoAll.checked) { return; } // skrypt zaznacza „Wybierz wszystkie” sam przy wpisie
		const all = allBox();
		if (!all || !all.id) { return; }
		const l = el('label', all.checked ? '☑ Wybierz wszystkie (zaznaczone)' : '☐ Wybierz wszystkie (All)', { for: all.id, class: 'btn' });
		parent.append(l);
	}
	allBox()?.addEventListener('change', () => { if (state) { render(); } });

	function undoLast() {
		ask('Cofnąć ostatnie potwierdzenie? Użyj tego tylko, jeśli partia NIE została wysłana.', [
			['Tak, cofnij', () => {
				checkRevision();
				const done = state.done.slice();
				const last = done.pop();
				saveState({ ...state, done });
				batchView = last;
				render();
				msg(`Partia ${last + 1} znów czeka na wpis.`);
			}],
			['Anuluj', null]
		]);
	}

	// ---------- Opracowanie planu ----------
	function planStats(rows, w) {
		const loads = rows.map(r => rebuildOf(r.send)).filter(x => x > 0);
		const deffs = rows.map(r => deffOf(r.send, w)).filter(x => x > 0);
		const avg = loads.reduce((a, b) => a + b, 0) / (loads.length || 1);
		return {
			villages: rows.length,
			minDeff: deffs.length ? Math.min(...deffs) : 0,
			maxDeff: deffs.length ? Math.max(...deffs) : 0,
			ratio: loads.length ? (Math.max(...loads) / avg).toFixed(2).replace('.', ',') : '1'
		};
	}
	function generate(already) {
		model = readTable();
		showHeader();
		const o = readOptions();
		o.already = already || zeros();
		const plan = makePlan(model.rows, o);
		if (!plan.batches.length) { msg('Brak wojsk spełniających ustawienia. Poprzedni plan bez zmian.', true); return; }
		const compact = {
			batches: plan.batches.map(b => ({ units: b.units, rows: b.rows.map(packRow) })),
			totals: plan.totals, deff: plan.deff, wantDeff: plan.wantDeff, wantSpy: plan.wantSpy, shortage: plan.shortage,
			stats: planStats(plan.rows, o.weights)
		};
		delete o.already;
		saveState({ schema: 3, version: VERSION, target: model.target.join('|'), created: Date.now(), opts: o, plan: compact, done: [], pending: null });
		savePrefs();
		batchView = 0;
		filledHere = false;
		settingsBox.open = false;
		render();
		const short = UNITS.filter(u => plan.shortage[u] > 0).length > 0 || plan.missingDeff > 0 ? [1] : [];
		msg(`Plan gotowy: ${plural(plan.batches.length, 'partia', 'partie', 'partii')}, ${vil(plan.rows.length)}${already ? ' (brakująca reszta)' : ''}.` + (short.length ? ' Są braki – szczegóły poniżej.' : ''), short.length > 0);
	}

	button(actions, 'Opracuj plan', () => {
		if (state?.pending) { throw Error('Najpierw rozstrzygnij wpisaną partię (wysłana / nie wysłana).'); }
		if (state && nextOpen() >= 0) {
			const sent = sentTotals();
			const anySent = UNITS.some(u => sent[u]);
			ask(anySent
				? 'Masz niedokończony plan z potwierdzonymi partiami. Nowy plan od zera wyśle obstawę drugi raz.'
				: 'Masz niedokończony plan. Zastąpić go?', [
				...(anySent ? [['Zaplanuj brakującą resztę', () => { try { generate(sent); } catch (e) { msg(e.message, true); } }]] : []),
				[anySent ? 'Nowy plan od zera' : 'Zastąp plan', () => { try { generate(null); } catch (e) { msg(e.message, true); } }],
				['Anuluj', null]
			]);
			return;
		}
		generate(null);
	}, 'po-main');
	const delBtn = button(actions, 'Usuń plan', () => {
		if (!state) { msg('Brak zapisanego planu.'); return; }
		ask('Usunąć zapisany plan? Nie zmienia to żadnych rozkazów w grze.', [
			['Usuń', () => { try { saveState(null); filledHere = false; render(); msg('Usunięto plan.'); } catch (e) { msg(e.message, true); } }],
			['Anuluj', null]
		]);
	});
	button(actions, 'Zamknij', () => panel.remove());
	button(sizeRow, 'Przywróć domyślne', () => {
		for (const [k, v] of Object.entries(DEFAULTS)) { fields[k].value = String(v); }
		split.checked = true;
		for (const u of model.units) {
			uf[u].en.checked = true; uf[u].wt.value = WEIGHT[u]; uf[u].re.value = 0;
		}
		updateModeInfo(); savePrefs();
		msg('Przywrócono ustawienia domyślne.');
	});
	button(sizeRow, 'Ustaw 1000 wiosek na stronę', () => {
		const input = document.querySelector('#change_pagesize input[name="page_size"]');
		if (!input || input.disabled || input.readOnly) { throw Error('Nie znalazłem pola liczby wiosek na stronę.'); }
		input.value = '1000';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new Event('change', { bubbles: true }));
		msg('Wpisano 1000. Kliknij w grze „Zmień”, aby przeładować tabelę.');
	});
	maxBtn.addEventListener('click', () => {
		try {
			const o = readOptions();
			// Ile deffa mogą oddać wioski (te same filtry co plan: włączone jednostki, „Zostaw”, %, czas, limity)
			const total = model.rows.map(r => deffOf(capsOf(r, o), o.weights)).filter(d => d > 0 && d >= o.minSend)
				.sort((a, b) => b - a).slice(0, o.limit).reduce((a, b) => a + b, 0);
			const n = Math.floor(total / o.packSize);
			if (o.inputMode === 'units') { fields.deff.value = String(total); } else { fields.packs.value = String(n); }
			updateModeInfo();
			savePrefs();
			msg(`Wioski na stronie mogą oddać ${plural(n, 'paczkę', 'paczki', 'paczek')} (${fmt(total)} deffa) – po odjęciu „Zostaw w wiosce” i z limitami wiosek.`);
		} catch (e) { msg(e.message, true); }
	});

	// Drugie kliknięcie skrótu: wpis kolejnej partii (gdy nic nie czeka na potwierdzenie).
	// Po przeładowaniu: jeśli z wiosek partii ubyło ≥95% wpisanych wojsk, partia na pewno poszła –
	// potwierdź ją i od razu wpisz następną (jedno kliknięcie skrótu). Inaczej panel pyta jak dotąd.
	const SENT_PROOF = 0.95;
	function autoAdvance() {
		if (!state?.pending || filledHere) { return false; }
		const ev = evidence();
		if (!ev.planned || ev.seen < ev.total || ev.dropped < ev.planned * SENT_PROOF) { return false; }
		const i = state.pending.batch;
		const next = state.plan.batches.findIndex((_, j) => j !== i && !state.done.includes(j));
		if (next < 0) {
			confirmSent();
			render();
			msg(`Partia ${i + 1} wysłana (ubyło ${Math.round(100 * ev.dropped / ev.planned)}% wojsk). Plan zakończony.`);
			return true;
		}
		try {
			fillBatch(next, true);
			msg(`Partia ${i + 1} wysłana (ubyło ${Math.round(100 * ev.dropped / ev.planned)}% wojsk). ` + status.textContent);
		} catch (e) {
			render();
			msg(`Partia ${i + 1} wygląda na wysłaną, ale nie wpisałem następnej: ${e.message}`, true);
		}
		return true;
	}

	panel.poShortcut = () => {
		try {
			if (!state) { msg('Ustaw parametry i opracuj plan.'); return; }
			if (autoAdvance()) { return; }
			if (state.pending) {
				msg(filledHere ? 'Partia jest wpisana – wyślij ją przyciskiem gry.' : 'Najpierw potwierdź, czy poprzednia partia została wysłana.', !filledHere);
				return;
			}
			const i = nextOpen();
			if (i < 0) { msg('Plan zakończony.'); return; }
			fillBatch(state.done.includes(batchView) ? i : batchView);
		} catch (e) { msg(e.message, true); }
	};

	// ---------- Przywrócenie zapisanego planu ----------
	try { if (planKey()) { storedRaw = localStorage.getItem(planKey()); state = JSON.parse(storedRaw || 'null'); } } catch (_) { state = null; }
	if (!(state?.schema === 3 && state.target === model.target.join('|') && Array.isArray(state.plan?.batches) && Array.isArray(state.done))) {
		state = null;
	} else if (state.pending && !Number.isInteger(state.pending.batch)) {
		state.pending = null;
	}
	render();
	if (state) { msg(state.pending ? 'Przywrócono plan. Potwierdź, czy wpisana partia została wysłana.' : 'Przywrócono plan. Możesz wpisać kolejną partię.'); }
	model.form.before(panel);
	autoAdvance();
})();

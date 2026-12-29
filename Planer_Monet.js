/*
 * Planer Monet v1.9.4
 * Autor: Mavionis
 *
 * Przegląd > Budynki: uruchom skrypt. (Na innym ekranie przenosi do Przeglądu > Budynki ze wszystkimi wioskami.)
 *
 * Pomaga w biciu złotych monet:
 *  - sam wybiera, w których Pałacach bić monety: jak najmniej Pałaców przy ustawionej największej odległości (domyślnie 10 pól)
 *    albo dokładnie tyle, ile podano, z jak najkrótszymi trasami; reszta wysyła do najbliższego,
 *  - pokazuje czas kupców w jedną stronę (z prędkości świata), kopiuje cały plan w BB,
 *  - pomija wioski leżące daleko od wszystkich Pałaców (np. osobna wyspa),
 *  - układa wioski z Pałacem w ranking: gdzie założyć najlepszą flagę „Obniżenie kosztu monet” i gdzie Bonus flagi,
 *  - wskazuje, gdzie zbudować nowy Pałac, żeby najbardziej skrócić trasy (z wymaganiami: Ratusz 20, Kuźnia 20, Rynek 10).
 * Teksty: po polsku na polskich światach, po angielsku na pozostałych.
 * Skrypt tylko czyta stronę i liczy – niczego nie buduje, nie wysyła i nie zmienia w grze.
 */
(function () {
	'use strict';

	const PL = typeof game_data !== 'undefined' && /^pl(?:[_-]|$)/i.test(game_data.locale || game_data.market || '');
	const tx = (pl, en) => (PL ? pl : en);
	const NAME = tx('Planer Monet', 'Coin Planner (Planer Monet)');
	const VERSION = 'v1.9.4';
	const NS = 'PlanerMonet';
	const PALACE_REQ = { main: 20, smith: 20, market: 10 };
	const REQ_NAMES = tx({ main: 'Ratusz', smith: 'Kuźnia', market: 'Rynek' }, { main: 'Headquarters', smith: 'Smithy', market: 'Market' });

	const DEFAULTS = { skip: '', useQueued: true, bonusMin: 6, far: 10, max: null, by: 'far' };   // by: 'far' = według odległości, 'max' = według liczby Pałaców

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = (msg, type = 'InfoMessage') => {
		if (typeof UI !== 'undefined' && UI[type]) { UI[type](esc(msg)); } else { alert(msg); }
	};
	const storageKey = key => `${NS}_${game_data.world}_${game_data.player.id}_${key}`;
	const storageGet = key => { try { return JSON.parse(localStorage.getItem(storageKey(key))); } catch (e) { return null; } };
	const storageSet = (key, val) => { try { localStorage.setItem(storageKey(key), JSON.stringify(val)); } catch (e) { /* brak miejsca */ } };
	const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const f1 = n => n.toFixed(1).replace('.', tx(',', '.'));
	// Kupiec: 6 minut na pole podzielone przez prędkość świata; null = prędkość nieznana, wtedy pokazujemy same pola
	let minPerField = null;
	const short = n => String(n).replace('.', tx(',', '.'));
	// czas jak na targu: 0:06:45
	const time = d => {
		const sec = Math.round(d * minPerField * 60), h = Math.floor(sec / 3600), two = n => String(n).padStart(2, '0');
		return `${h}:${two(Math.floor(sec / 60) % 60)}:${two(sec % 60)}`;
	};
	const withFields = d => `${f1(d)} ${tx('pola', 'fields')}${minPerField ? ` (${time(d)})` : ''}`;
	const withTime = d => f1(d) + (minPerField ? ` (${time(d)})` : '');
	// odmiana: 1 wioska, 2 wioski, 5 wiosek, 22 wioski
	const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
	// nazwy z liczbą w obu językach
	const palacesWord = n => tx(plural(n, 'Pałac', 'Pałace', 'Pałaców'), n === 1 ? 'Academy' : 'Academies');
	const villagesWord = n => tx(plural(n, 'wioska', 'wioski', 'wiosek'), n === 1 ? 'village' : 'villages');
	// pojemność spichlerza z poziomu (poziom 30 = 400 000)
	const storageCap = lvl => (lvl > 0 ? Math.round(1000 * Math.pow(1.2294934, lvl - 1)) : 0);

	const fieldLimit = n => Math.min(1500, Math.max(1, n || DEFAULTS.far));   // mapa ma 1000 × 1000 pól
	function loadSettings() {
		const s = Object.assign({}, DEFAULTS, storageGet('ustawienia') || {});
		s.bonusMin = Math.max(1, parseInt(s.bonusMin, 10) || DEFAULTS.bonusMin);
		s.far = fieldLimit(Number(String(s.far).replace(',', '.')));
		s.max = parseInt(s.max, 10) > 0 ? parseInt(s.max, 10) : null;
		s.by = s.max && (s.by === 'max' || !(storageGet('ustawienia') || {}).by) ? 'max' : 'far';   // dawniej wpisany limit Pałaców zawsze wygrywał
		return s;
	}

	// „500|500 501|502” → współrzędne; działa też numer z końca nazwy („7”, „101-106”) albo cała nazwa
	function nameMatcher(text) {
		const coords = new Set();
		const rest = String(text || '').replace(/\b(\d{1,3})\s*\|\s*(\d{1,3})\b/g, (m, x, y) => { coords.add(`${Number(x)}|${Number(y)}`); return ','; });
		const parts = rest.split(/[,;\n]+/).map(p => p.trim()).filter(Boolean);
		const ranges = [], names = [];
		parts.forEach(p => {
			const m = p.match(/^(\d+)\s*[-–]\s*(\d+)$/);
			if (m) { ranges.push([Number(m[1]), Number(m[2])].sort((a, b) => a - b)); }
			else if (/^\d+$/.test(p)) { ranges.push([Number(p), Number(p)]); }
			else { names.push(p.toLowerCase()); }
		});
		return v => {
			const n = (v.name.match(/(\d+)\s*$/) || [])[1];
			return coords.has(`${v.x}|${v.y}`) || names.includes(v.name.toLowerCase()) || (n !== undefined && ranges.some(([a, b]) => Number(n) >= a && Number(n) <= b));
		};
	}

	// ---------- Wioski z Przeglądu > Budynki ----------
	// Widok zwykły: wiersz tr#v_ID z komórkami td.b_main, td.b_snob…, kolejka w ul#building_order_ID.
	// Widok mobilny: wszystkie wioski w jednej tabeli, poziomy w td.building_main.village_ID…, kolejka w ul.orders_ID.
	function readVillages() {
		const table = $('#buildings_table');
		const list = [];
		table.find('.quickedit-vn').each(function () {
			const qe = $(this);
			const id = Number(qe.data('id'));
			const label = qe.find('.quickedit-label').first();
			const name = String(label.attr('data-text') ?? label.data('text') ?? '').trim();
			const m = label.text().match(/\((\d{1,3})\|(\d{1,3})\)\s*[A-Z]\d+\s*$/);
			if (!id || !m) { return; }
			const row = table.find('tr#v_' + id);
			const lvl = b => parseInt((row.length ? row.find('td.b_' + b) : table.find(`td.building_${b}.village_${id}`)).first().text(), 10) || 0;
			const queue = $(`#building_order_${id}, ul.orders_${id}`);
			list.push({
				id, name, x: Number(m[1]), y: Number(m[2]),
				main: lvl('main'), smith: lvl('smith'), market: lvl('market'), storage: lvl('storage'),
				palace: lvl('snob') > 0, queuedPalace: queue.find('img[src*="buildings/snob."]').length > 0
			});
		});
		return list;
	}

	// ---------- Obliczenia ----------
	// przypisanie wiosek wysyłających do najbliższego Pałacu
	function assign(villages, palaces) {
		const groups = new Map(palaces.map(p => [p.id, { palace: p, senders: [] }]));
		let longest = null;
		villages.forEach(v => {
			if (groups.has(v.id)) { return; }
			let best = null, bd = Infinity;
			palaces.forEach(p => { const d = dist(v, p); if (d < bd - 1e-9 || (Math.abs(d - bd) < 1e-9 && p.id < best.id)) { bd = d; best = p; } });
			if (!best) { return; }
			groups.get(best.id).senders.push({ v, d: bd });
			if (!longest || bd > longest.d) { longest = { v, p: best, d: bd }; }
		});
		const all = [...groups.values()].flatMap(g => g.senders);
		return { groups: [...groups.values()], longest, avg: all.length ? all.reduce((t, s) => t + s.d, 0) / all.length : 0 };
	}

	// ile surowców mieszczą razem wioski grupy – im więcej, tym lepsza flaga się tu przyda
	const groupStorage = g => [g.palace, ...g.senders.map(x => x.v)].reduce((t, v) => t + storageCap(v.storage), 0);

	// Wybiera jak najmniej Pałaców tak, żeby każda wioska miała któryś w zasięgu „limit”.
	function choosePalaces(villages, palaces, limit) {
		const covers = palaces.map(p => villages.map((v, i) => (dist(v, p) <= limit + 1e-9 ? i : -1)).filter(i => i >= 0));
		const near = villages.map(() => []);
		covers.forEach((list, p) => list.forEach(i => near[i].push(p)));
		const count = villages.map(() => 0), weight = villages.map(() => 1), moved = palaces.map(() => 0);
		const used = new Set();
		let left = villages.length;
		const add = p => { used.add(p); covers[p].forEach(i => { if (!count[i]++) { left--; } }); };
		const remove = p => { used.delete(p); covers[p].forEach(i => { if (!--count[i]) { left++; } }); };
		const gain = p => covers[p].reduce((t, i) => t + (count[i] ? 0 : weight[i]), 0);
		const loss = p => covers[p].reduce((t, i) => t + (count[i] === 1 ? weight[i] : 0), 0);
		const top = (list, score) => list.reduce((b, p) => { const x = score(p); return !b || x > b.x || (x === b.x && moved[p] < moved[b.p]) ? { p, x } : b; }, null);
		// start: po kolei Pałac, który obejmuje najwięcej jeszcze nieobjętych wiosek
		while (left) {
			const b = top(palaces.map((_, p) => p).filter(p => !used.has(p)), gain);
			if (!b || !b.x) { break; }
			add(b.p);
		}
		let best = { set: [...used], left };
		const tries = Math.round(10000 * Math.min(1, 600 / villages.length));
		// ulepszanie: zdejmij najmniej potrzebny Pałac i dołóż inny tam, gdzie brakuje; wioski, które często zostają bez Pałacu, ważą więcej
		for (let step = 1; step <= tries && used.size > 1; step++) {
			if (left < best.left || (left === best.left && used.size < best.set.length)) { best = { set: [...used], left }; }
			if (!left) { const b = top([...used], p => -loss(p)); remove(b.p); moved[b.p] = step; continue; }
			const out = top([...used], p => -loss(p));
			remove(out.p); moved[out.p] = step;
			const open = count.map((c, i) => i).filter(i => !count[i]);
			const i = open[Math.floor(pseudo(step) * open.length)];
			const b = top(near[i].filter(p => p !== out.p && !used.has(p)), gain) || out;
			add(b.p); moved[b.p] = step;
			count.forEach((c, k) => { if (!c) { weight[k]++; } });
		}
		if (left < best.left || (left === best.left && used.size < best.set.length)) { best = { set: [...used], left }; }
		return best.set.map(p => palaces[p]);
	}

	// liczby „losowe”, ale zawsze te same – ten sam układ wiosek daje ten sam plan
	const pseudo = n => { const x = Math.abs(Math.sin(n) * 1e4); return x - Math.floor(x); };
	// Suma tras kupców przy danych Pałacach; trasa ponad limit liczy się jak bardzo długa, więc takich planów unikamy
	const OVER = 1e6;
	const totalRoute = (villages, chosen, limit) => villages.reduce((t, v) => {
		const d = Math.min(...chosen.map(p => dist(v, p)));
		return t + (d > limit + 1e-9 ? OVER + d : d);
	}, 0);
	// Zamienia po jednym Pałacu, dopóki trasy razem się skracają (liczba Pałaców zostaje ta sama)
	function shortenRoutes(villages, palaces, start, limit) {
		const cost = palaces.map(p => villages.map(v => { const d = dist(v, p); return d > limit + 1e-9 ? OVER + d : d; }));
		const set = start.map(p => palaces.indexOf(p));
		for (let step = 0; step < 300; step++) {
			// dla każdej wioski: jej Pałac i drugi najbliższy (gdyby ten pierwszy zniknął)
			const first = [], second = [], owner = [];
			villages.forEach((_, i) => {
				let a = Infinity, b = Infinity, o = 0;
				set.forEach((p, k) => { const c = cost[p][i]; if (c < a) { b = a; a = c; o = k; } else if (c < b) { b = c; } });
				first.push(a); second.push(b); owner.push(o);
			});
			let best = { gain: 1e-6 };
			palaces.forEach((_, q) => {
				if (set.includes(q)) { return; }
				const loss = set.map(() => 0);
				let gain = 0;
				villages.forEach((__, i) => {
					const c = cost[q][i];
					if (c < first[i]) { gain += first[i] - c; } else { loss[owner[i]] += Math.min(second[i], c) - first[i]; }
				});
				const out = loss.indexOf(Math.min(...loss));
				if (gain - loss[out] > best.gain) { best = { gain: gain - loss[out], out, q }; }
			});
			if (best.q === undefined) { break; }
			set[best.out] = best.q;
		}
		return set.map(p => palaces[p]);
	}
	const shuffled = (list, seed) => list.map((p, i) => ({ p, k: pseudo(seed * 1000 + i) })).sort((a, b) => a.k - b.k).map(x => x.p);
	// Dokłada po jednym Pałacu tam, gdzie najbardziej skraca trasy
	function addPalaces(villages, palaces, start, count, limit) {
		const chosen = start.slice();
		while (chosen.length < Math.min(count, palaces.length)) {
			const near = villages.map(v => Math.min(Infinity, ...chosen.map(p => dist(v, p))));
			let best = null;
			palaces.forEach(p => {
				if (chosen.includes(p)) { return; }
				const sum = villages.reduce((t, v, i) => { const d = Math.min(near[i], dist(v, p)); return t + (d > limit + 1e-9 ? OVER + d : d); }, 0);
				if (!best || sum < best.sum - 1e-9) { best = { p, sum }; }
			});
			chosen.push(best.p);
		}
		return chosen;
	}

	// Najlepsze miejsca na nowy Pałac: najpierw te, dzięki którym najmniej wiosek zostaje za daleko (outside), potem najkrótsze trasy
	function newPalacePlaces(outside, active, palaces, far, worthIt = () => true) {
		const everyone = active.concat(outside);
		return everyone.filter(v => !v.palace && !v.queuedPalace && !palaces.includes(v)).map(c => {
			const still = outside.filter(v => v !== c && dist(v, c) > far + 1e-9);
			const after = assign(everyone.filter(v => !still.includes(v)), palaces.concat(c));
			const missing = Object.keys(PALACE_REQ).filter(k => c[k] < PALACE_REQ[k]).map(k => `${REQ_NAMES[k]} ${c[k]}/${PALACE_REQ[k]}`);
			return { c, after, left: still.length, takes: after.groups.find(x => x.palace.id === c.id).senders.length, missing };
			// miejsce ma sens, gdy ktoś tam wyśle surowce albo gdy sama wioska ma za daleko i bez Pałacu nie bije monet
		}).filter(x => (x.takes > 0 || !palaces.length || outside.includes(x.c)) && worthIt(x)).sort((a, b) => a.left - b.left || a.after.avg - b.after.avg || b.takes - a.takes).slice(0, 5);
	}

	// previous: id Pałaców z ostatniego planu; zostają, jeśli nowy plan nie jest wyraźnie lepszy – przenoszenie flag kosztuje czas
	function analyse(villages, settings, previous = []) {
		const s = settings;
		const skip = nameMatcher(s.skip);
		const isPalace = v => v.palace || (s.useQueued && v.queuedPalace);
		const allPalaces = villages.filter(v => isPalace(v) && !skip(v));
		if (!allPalaces.length) {   // bez Pałacu nie ma planu, ale jest rada, gdzie zbudować pierwszy
			return { none: true, palaces: [], ranking: [], candidates: newPalacePlaces(villages.filter(v => !skip(v)), [], [], s.far) };
		}
		const byCount = !!s.max;   // podana liczba Pałaców: odległość nie ogranicza, wszystkie wioski biorą udział
		// wioski dalej niż s.far pól od każdego Pałacu nie biorą udziału (np. osobna wyspa)
		const tooFar = byCount ? [] : villages.filter(v => !skip(v) && !isPalace(v) && Math.min(...allPalaces.map(p => dist(v, p))) > s.far + 1e-9);
		const active = villages.filter(v => !skip(v) && !tooFar.includes(v));
		const old = previous.map(id => allPalaces.find(p => p.id === id)).filter(Boolean);
		let palaces;
		if (byCount) {
			// tyle Pałaców, ile podano, i wszystkie trasy razem jak najkrótsze
			const starts = [[]];
			for (let i = 1; i <= Math.min(12, Math.floor(60000 / active.length / Math.max(20, s.max))); i++) { starts.push([allPalaces[Math.floor(pseudo(i) * allPalaces.length)]]); }
			palaces = starts.map((first, i) => {
				const start = i % 2 ? shuffled(allPalaces, i).slice(0, s.max) : addPalaces(active, allPalaces, first, s.max, Infinity);
				const list = shortenRoutes(active, allPalaces, start, Infinity);
				return { list, sum: totalRoute(active, list, Infinity) };
			}).reduce((a, b) => (b.sum < a.sum - 1e-6 ? b : a)).list;
			if (old.length === palaces.length && totalRoute(active, old, Infinity) <= 1.05 * totalRoute(active, palaces, Infinity)) { palaces = old; }
		} else {
			// jak najmniej Pałaców przy zadanej odległości, a przy tej samej liczbie jak najkrótsze trasy razem
			palaces = shortenRoutes(active, allPalaces, choosePalaces(active, allPalaces, s.far), s.far);
			// poprzedni plan (w razie potrzeby z jednym dołożonym Pałacem) zostaje tylko przy tej samej, najmniejszej liczbie Pałaców
			const same = !old.length ? null : [old, addPalaces(active, allPalaces, old, old.length + 1, s.far)]
				.find(list => list.length <= palaces.length && totalRoute(active, list, s.far) <= 1.05 * totalRoute(active, palaces, s.far));
			if (same) { palaces = same; }
		}
		const resting = allPalaces.filter(p => !palaces.includes(p));
		const now = assign(active, palaces);
		const ranking = now.groups.map(g => Object.assign(g, { store: groupStorage(g), far: g.senders.reduce((m, x) => Math.max(m, x.d), 0) }))
			.sort((a, b) => b.store - a.store || b.senders.length - a.senders.length || a.palace.id - b.palace.id);
		// gdzie nowy Pałac: miejsca, które pomogą wioskom „za daleko”, albo o ponad 5% lepsze niż każdy wolny Pałac
		const bestResting = Math.min(Infinity, ...resting.map(p => assign(active, palaces.concat(p)).avg));
		const candidates = newPalacePlaces(tooFar, active, palaces, s.far, x => x.left < tooFar.length || x.after.avg < bestResting * 0.95);
		return { active, skipped: villages.filter(skip).length, tooFar, palaces, resting, now, ranking, candidates };
	}

	// ---------- Panel ----------
	function render(s, villages) {
		$('#' + NS).remove();
		if (!$('#' + NS + '_css').length) {
			$('head').append(`<style id="${NS}_css">#${NS} label{display:inline;margin:0;white-space:nowrap}#${NS} input[type=text]{vertical-align:middle}
				#${NS} input[type=checkbox]{vertical-align:middle;margin:0 3px 0 0}#${NS} small{color:#5a4a2a}#${NS} td.num{text-align:right;white-space:nowrap}</style>`);
		}
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small></h3>
				<table class="vis" style="width:100%">
					<tr><th colspan="2">${tx(`Ustawienia`, `Settings`)}</th></tr>
					<tr><td style="width:150px;vertical-align:top;padding-top:6px">${tx('Podziel wioski według', 'Split villages by')}</td><td>
						<div data-by="far"><label><input type="radio" name="${NS}_by" value="far" ${s.by === 'far' ? 'checked' : ''}> ${tx('odległości od Pałacu: najdalej', 'distance to the Academy: up to')}</label>
							<input type="text" id="${NS}_far" inputmode="decimal" style="width:35px"> <span id="${NS}_farUnit"></span>${minPerField
						? ` = <input type="text" id="${NS}_h" inputmode="numeric" style="width:25px"> h <input type="text" id="${NS}_min" inputmode="numeric" style="width:25px"> min <span id="${NS}_sec"></span>` : ''}</div>
						<div data-by="max"><label><input type="radio" name="${NS}_by" value="max" ${s.by === 'max' ? 'checked' : ''}> ${tx('liczby Pałaców:', 'number of Academies:')}</label>
							<input type="text" id="${NS}_max" value="${s.max || ''}" inputmode="numeric" style="width:35px"></div></td></tr>
					<tr><td>${tx('Bonus flagi', 'Flag Booster')}</td><td>${tx('od', 'from')} <input type="text" id="${NS}_bonus" value="${s.bonusMin}" style="width:35px"> ${tx('wiosek w grupie', 'villages in a group')}</td></tr>
					<tr><td>${tx('Pomiń wioski', 'Skip villages')}</td><td><input type="text" id="${NS}_skip" value="${esc(s.skip)}" style="width:220px" placeholder="${tx('współrzędne, np. 500|500 501|502', 'coordinates, e.g. 500|500 501|502')}"> <small>${tx('np. te z małym spichlerzem', 'e.g. those with a small Warehouse')}</small></td></tr>
					<tr><td>${tx('Pałac w budowie', 'Academy under construction')}</td><td><label><input type="checkbox" id="${NS}_queued" ${s.useQueued ? 'checked' : ''}> ${tx('licz jak gotowy', 'count as finished')}</label></td></tr>
				</table>
				<div id="${NS}_out"></div>
			</div>`);
		let far = s.far; // dokładny limit w polach; okienka pokazują go z jednym miejscem po przecinku
		let plan = null;
		const byMax = () => $(`input[name=${NS}_by]:checked`).val() === 'max';
		let max = s.max; // ostatnio podana liczba Pałaców; puste okienko jej nie kasuje
		const redraw = () => {
			const cur = {
				skip: String($(`#${NS}_skip`).val()),
				far,
				max, by: byMax() ? 'max' : 'far',
				useQueued: $(`#${NS}_queued`).is(':checked'), bonusMin: Math.max(1, parseInt($(`#${NS}_bonus`).val(), 10) || DEFAULTS.bonusMin)
			};
			storageSet('ustawienia', cur);
			try { 
				plan = analyse(villages, Object.assign({}, cur, { max: byMax() ? max : null }), [].concat(storageGet('plan') || []));
				if (!plan.none) { storageSet('plan', plan.palaces.map(p => p.id)); }
				$(`#${NS}_out`).html(results(plan, cur));
			}
			catch (ex) { $(`#${NS}_out`).html(`<p style="color:#b00"><b>${esc(typeof ex === 'string' ? ex : tx('Błąd obliczeń.', 'Calculation error.'))}</b></p>`); if (typeof ex !== 'string') { console.error(NAME, ex); } }
		};
		// pola oraz godziny i minuty to jedno ustawienie: zmiana jednego przelicza drugie
		const number = id => { const n = Number(String($(`#${NS}_${id}`).val()).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
		const one = n => short(Math.round(n * 10) / 10);
		const showFar = () => $(`#${NS}_far`).val(one(far));
		const showSec = sec => $(`#${NS}_sec`).text(sec ? `${sec} s` : ''); // sekund się nie wpisuje, wynikają z pól
		const showTime = () => {
			const sec = Math.round(far * minPerField * 60);
			$(`#${NS}_h`).val(Math.floor(sec / 3600));
			$(`#${NS}_min`).val(Math.floor(sec / 60) % 60);
			showSec(sec % 60);
		};
		const units = () => {
			const n = Math.round(far * 10) / 10;
			$(`#${NS}_farUnit`).text(tx(Number.isInteger(n) ? plural(n, 'pole', 'pola', 'pól') : 'pola', n === 1 ? 'field' : 'fields'));
		};
		showFar(); showTime(); units();
		// nieużywana część jest przygaszona; pisanie w niej od razu ją wybiera
		const showBy = () => $(`#${NS} [data-by]`).each(function () { $(this).css('opacity', $(this).data('by') === (byMax() ? 'max' : 'far') ? 1 : 0.45); });
		const choose = by => {
			$(`input[name=${NS}_by][value=${by}]`).prop('checked', true);
			if (by === 'max' && !max) { max = Math.max(1, plan ? plan.palaces.length : 1); $(`#${NS}_max`).val(max); }   // na start tyle Pałaców, ile wyszło z odległości
			showBy();
		};
		showBy();
		let timer = null;
		$('#' + NS).on('input', 'input:not([readonly])', function () {
			const timeBox = this.id === NS + '_h' || this.id === NS + '_min';
			if (timeBox || this.id === NS + '_far') {
				far = fieldLimit(timeBox ? (number('h') * 60 + number('min')) / minPerField : number('far'));
				if (timeBox) { showFar(); showSec(0); } else { showTime(); }
				units();
				choose('far');
			}
			if (this.id === NS + '_max') { max = parseInt($(this).val(), 10) > 0 ? parseInt($(this).val(), 10) : max || 1; choose('max'); }
			if (this.type === 'radio') { choose(this.value); }
			clearTimeout(timer);
			timer = setTimeout(redraw, 400); // licz dopiero, gdy gracz skończy pisać
		});
		$(`#${NS}_max`).on('change', function () { $(this).val(max || ''); });
		// po wyjściu z okienek pokaż to, dla czego naprawdę liczony jest plan (puste pole, 90 min → 1 h 30 min);
		// przejście między godzinami a minutami niczego nie poprawia, bo gracz jeszcze wpisuje czas
		$(`#${NS}_far, #${NS}_h, #${NS}_min`).on('focusout', function (e) {
			const time = [`${NS}_h`, `${NS}_min`];
			if (time.includes(this.id) && e.relatedTarget && time.includes(e.relatedTarget.id)) { return; }
			showFar(); showTime();
		});
		// współrzędne albo cały plan BB: pokaż do skopiowania i spróbuj wstawić do schowka
		const copy = text => {
			$(`#${NS}_copybox`).show().find('textarea').val(text).trigger('focus').trigger('select');
			try { navigator.clipboard && navigator.clipboard.writeText(text).catch(() => {}); } catch (ex) { /* zostaje ręczne kopiowanie */ }
		};
		$('#' + NS).on('click', `.${NS}_copy`, function (e) { e.preventDefault(); copy(String($(this).data('coords'))); });
		$('#' + NS).on('click', `#${NS}_bb`, e => { e.preventDefault(); copy(bbPlan(plan)); });
		redraw();
	}

	const PLACES_TITLE = tx('Gdzie zbudować nowy Pałac', 'Where to build a new Academy');
	const FLAG_NOTE = tx('Najlepszą flagę „Obniżenie kosztu monet” daj wiosce nr 1, następną nr 2 itd.', 'Put your best “Lower coin costs” flag in village no. 1, the next best in no. 2 and so on.');
	// Cały plan do notatnika albo na forum: Pałac, a pod nim spoiler z samymi współrzędnymi (do wklejenia w grupy)
	function bbPlan(a) {
		const plain = list => list.map(v => `${v.x}|${v.y}`).join(' ');
		const spoiler = list => `[spoiler=${tx('współrzędne', 'coordinates')}]${plain(list)}[/spoiler]`;
		const groups = a.ranking.map((g, i) => {
			const n = g.senders.length, soon = g.palace.queuedPalace && !g.palace.palace ? ` ${tx('(w budowie)', '(under construction)')}` : '';
			const head = `[b]${i + 1}.[/b] [coord]${g.palace.x}|${g.palace.y}[/coord]${soon} – `;
			return n ? `${head}${n} ${villagesWord(n)}, ${tx('najdalej', 'farthest')} ${withFields(g.far)}\n${spoiler(byDistance(g).map(x => x.v))}` : `${head}${tx('bije sama, tylko ze swoich surowców', 'mints alone, only from its own resources')}`;
		});
		if (a.tooFar.length) { groups.push(`${tx('Za daleko, pominięte', 'Too far, left out')}: ${a.tooFar.length}\n${spoiler(a.tooFar)}`); }
		if (a.candidates.length) {
			const places = a.candidates.map(x => `[coord]${x.c.x}|${x.c.y}[/coord] – ${tx('wyśle tu', 'sending here')}: ${x.takes}${x.missing.length ? `, ${tx('brakuje', 'missing')}: ${x.missing.join(', ')}` : ''}`);
			groups.push(`[b]${PLACES_TITLE}[/b] (${tx('do wyboru', 'pick one')})\n${places.join('\n')}`);
		}
		return `[b]${tx('Gdzie bić monety', 'Where to mint coins')}[/b]\n${FLAG_NOTE}\n\n${groups.join('\n\n')}`;
	}
	const byDistance = g => g.senders.slice().sort((p, q) => p.d - q.d);

	function results(a, s) {
		const copyLink = (list, text) => `<a href="#" class="${NS}_copy" data-coords="${list.map(v => `${v.x}|${v.y}`).join(' ')}">[${text}]</a>`;
		const coordsWord = tx('współrzędne', 'coordinates');
		const tag = v => esc(v.name) + (v.queuedPalace && !v.palace ? ` <small>${tx('(w budowie)', '(under construction)')}</small>` : '');
		const rank = a.ranking.map((g, i) => {
			const n = g.senders.length;
			return `<tr>
				<td class="num"><b>${i + 1}</b></td><td><b>${tag(g.palace)}</b> <small>${g.palace.x}|${g.palace.y}</small></td>
				<td>${n ? `<details style="display:inline-block;vertical-align:top;margin:0"><summary style="cursor:pointer">${n} ${villagesWord(n)}</summary>${byDistance(g).map(x => `${esc(x.v.name)} <small>${f1(x.d)}</small>`).join(', ')}</details> ${copyLink(byDistance(g).map(x => x.v), coordsWord)}`
					: `<small>${tx('bije sama, tylko ze swoich surowców', 'mints alone, only from its own resources')}</small>`}</td>
				<td class="num">${n ? withTime(g.far) : '–'}</td>
				<td>${n >= s.bonusMin ? `<b style="color:#060">${tx('TAK', 'YES')}</b>` : `<small>${tx('nie', 'no')}</small>`}</td></tr>`;
		}).join('');
		const places = `<table class="vis" style="margin-top:4px">
			<tr><th>${tx('Wioska', 'Village')}</th><th>${tx('Wyśle tu wiosek', 'Villages sending here')}</th><th>${tx('Średnia trasa', 'Average route')}</th><th>${tx('Wymagania', 'Requirements')}</th></tr>
			${a.candidates.map(x => `<tr><td><b>${esc(x.c.name)}</b> <small>${x.c.x}|${x.c.y}</small></td><td class="num">${x.takes}</td><td class="num">${withTime(x.after.avg)}</td>
				<td>${x.missing.length ? `<span style="color:#b00">${x.missing.join(', ')}</span>` : `<span style="color:#060">${tx('spełnia', 'met')}</span>`}</td></tr>`).join('')}</table>`;
		if (a.none) {
			return `<p style="margin:8px 0 4px 0">${tx('Nie masz jeszcze Pałacu.', 'You have no Academy yet.')}</p>${a.candidates.length ? `<b>${PLACES_TITLE}</b>${places}` : ''}`;
		}
		const L = a.now.longest;
		return `
			<p style="margin:8px 0 4px 0">${tx('Bij monety w', 'Mint coins in')} <b>${a.palaces.length}</b> ${tx(a.palaces.length === 1 ? 'Pałacu' : 'Pałacach', palacesWord(a.palaces.length))}${a.resting.length ? `, ${a.resting.length === 1 ? tx('pozostały Pałac tylko wysyła surowce', 'the other Academy only sends resources') : tx('pozostałe Pałace tylko wysyłają surowce', 'the other Academies only send resources')}` : ''}.
				${L ? `${tx('Trasa', 'Route')}: ${tx('średnio', 'average')} <b>${withFields(a.now.avg)}</b>, ${tx('najdłużej', 'longest')} <b>${withFields(L.d)}</b> <small>(${esc(L.v.name)} → ${esc(L.p.name)})</small>.` : ''}
				${a.tooFar.length ? `<br>${tx('Za daleko, pomijam', 'Too far, left out')}: <small>${a.tooFar.map(v => esc(v.name)).join(', ')}</small>` : ''}</p>
			<p style="margin:0 0 4px 0"><a href="#" id="${NS}_bb"><b>[${tx('skopiuj cały plan w BB', 'copy the whole plan as BB code')}]</b></a> ${copyLink(a.ranking.map(g => g.palace), tx('współrzędne Pałaców', 'Academy coordinates'))}</p>
			<div id="${NS}_copybox" style="display:none;margin:2px 0 4px 0"><textarea rows="4" readonly style="width:98%"></textarea><br><small>${tx('Skopiowane do schowka (jeśli przeglądarka pozwoliła).', 'Copied to the clipboard (if the browser allowed it).')}</small></div>
			<div style="overflow-x:auto"><table class="vis" style="width:100%">
				<tr><th>${tx('Nr', 'No.')}</th><th>${tx('Bij monety w', 'Mint in')}</th><th>${tx('Surowce z', 'Resources from')}</th><th>${tx('Najdalej (pola)', 'Farthest (fields)')}</th><th>${tx('Bonus flagi', 'Flag Booster')}</th></tr>
				${rank}
			</table></div>
			<p style="margin:4px 0 8px 0"><small>${FLAG_NOTE}</small></p>
			${a.candidates.length ? `<details><summary style="cursor:pointer"><b>${PLACES_TITLE}</b></summary>${places}</details>` : ''}`;
	}

	// ---------- Start ----------
	function main() {
		if (typeof game_data === 'undefined') { notify(`${NAME}: ${tx(`uruchom skrypt w grze.`, `run the script in the game.`)}`); return; }
		const url = location.href;
		const onBuildings = game_data.screen === 'overview_villages' && (game_data.mode === 'buildings' || /[?&]mode=buildings(&|#|$)/.test(url));
		// zawsze wszystkie wioski: strona „wszystkie” i grupa „wszystkie” (gra pamięta ostatnio wybraną grupę)
		const allGroup = String(game_data.group_id ?? '0') === '0';
		if (!onBuildings || !/[?&]page=-1(&|#|$)/.test(url) || !allGroup) {
			const t = game_data.player.sitter && Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '';
			location.href = `/game.php?village=${game_data.village.id}${t}&screen=overview_villages&mode=buildings&group=0&page=-1`;
			return;
		}
		if (!$('#buildings_table').length) {
			notify(`${NAME}: ${tx(`nie widzę tabeli budynków – odśwież stronę i uruchom skrypt ponownie.`, `buildings table not found – reload the page and run the script again.`)}`, 'ErrorMessage');
			return;
		}
		const villages = readVillages();
		if (!villages.length) { notify(`${NAME}: ${tx(`nie znalazłem wiosek w tabeli budynków.`, `no villages found in the buildings table.`)}`, 'ErrorMessage'); return; }
		loadSpeed().then(() => render(loadSettings(), villages));
	}

	// Prędkość świata nie zmienia się, więc pobieramy ją z gry raz i zapamiętujemy
	function loadSpeed() {
		const use = speed => { if (speed > 0) { minPerField = 6 / speed; } return speed > 0; };
		if (use(Number(storageGet('predkosc')))) { return Promise.resolve(); }
		return new Promise(done => {
			$.ajax({ url: '/interface.php?func=get_config', dataType: 'xml', timeout: 5000 })
				.done(xml => { const speed = Number($(xml).find('config > speed').text()); if (use(speed)) { storageSet('predkosc', speed); } })
				.always(() => done());
		});
	}

	if (Date.now() - (window[NS + '_lastRun'] || 0) < 500) { return; } // gra potrafi wykonać skrót dwa razy naraz
	window[NS + '_lastRun'] = Date.now();
	try { main(); } catch (ex) {
		notify(`${NAME}: ${tx('błąd', 'error')} – ${ex && ex.message ? ex.message : ex}`, 'ErrorMessage');
		console.error(NAME, ex);
	}
})();

/*
 * Planer Monet v1.9.10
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
	const VERSION = 'v1.9.10';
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
	function nameMatcher(text, villages) {
		const coords = new Set();
		const rest = String(text || '').replace(/\b(\d{1,3})\s*\|\s*(\d{1,3})\b/g, (m, x, y) => { coords.add(`${Number(x)}|${Number(y)}`); return ','; });
		// „7 12 101-106 Wioska 020”: numery można rozdzielić też spacją, chyba że tak nazywa się wioska
		const isName = p => villages.some(v => v.name.toLowerCase() === p.toLowerCase());
		const parts = rest.split(/[,;\n]+/).map(p => p.trim()).filter(Boolean).flatMap(p => {
			const m = !isName(p) && p.replace(/(\d)\s*[-–—]\s*(?=\d)/g, '$1-').match(/^((?:\d+(?:-\d+)?(?:\s+|$))+)(.*)$/);
			return m ? m[1].trim().split(/\s+/).concat(m[2].trim() || []) : [p];
		});
		const ranges = [], names = [];
		parts.forEach(p => {
			const m = p.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
			if (isName(p)) { names.push(p.toLowerCase()); }
			else if (m) { ranges.push([Number(m[1]), Number(m[2])].sort((a, b) => a - b)); }
			else if (/^\d+$/.test(p)) { ranges.push([Number(p), Number(p)]); }
			else { names.push(p.toLowerCase()); }
		});
		const endNumber = v => Number((v.name.match(/(\d+)\s*$/) || [])[1] || NaN);
		const inRange = (v, [a, b]) => endNumber(v) >= a && endNumber(v) <= b;
		const matcher = v => coords.has(`${v.x}|${v.y}`) || names.includes(v.name.toLowerCase()) || ranges.some(range => inRange(v, range));
		// wpisy, które nie pasują do żadnej wioski: gracz ma to zobaczyć, a nie myśleć, że wioska jest pominięta
		matcher.unknown = [...coords].filter(c => !villages.some(v => `${v.x}|${v.y}` === c))
			.concat(names.filter(name => !isName(name)), ranges.filter(range => !villages.some(v => inRange(v, range))).map(([a, b]) => (a === b ? a : `${a}-${b}`)));
		return matcher;
	}

	// ---------- Wioski z Przeglądu > Budynki ----------
	// Widok zwykły: wiersz tr#v_ID z komórkami td.b_main, td.b_snob…, kolejka w ul#building_order_ID.
	// Widok mobilny: wszystkie wioski w jednej tabeli, poziomy w td.building_main.village_ID…, kolejka w ul.orders_ID.
	function readVillages() {
		const table = $('#buildings_table');
		const list = [];
		let read = 0;
		table.find('.quickedit-vn').each(function () {
			const qe = $(this);
			const id = Number(qe.data('id'));
			const label = qe.find('.quickedit-label').first();
			const name = String(label.attr('data-text') ?? label.data('text') ?? '').trim();
			const m = label.text().match(/\((\d{1,3})\|(\d{1,3})\)\s*[A-Z]\d+\s*$/);
			if (!id || !m) { return; }
			const row = table.find('tr#v_' + id);
			const cell = b => (row.length ? row.find('td.b_' + b) : table.find(`td.building_${b}.village_${id}`)).first();
			const lvl = b => parseInt(cell(b).text(), 10) || 0;
			if (cell('main').length) { read++; }   // Ratusz ma każda wioska: brak tej komórki = nieodczytane poziomy
			const queue = $(`#building_order_${id}, ul.orders_${id}`);
			list.push({
				id, name, x: Number(m[1]), y: Number(m[2]),
				main: lvl('main'), smith: lvl('smith'), market: lvl('market'), storage: lvl('storage'),
				palace: lvl('snob') > 0, queuedPalace: queue.find('img[src*="buildings/snob"]').length > 0
			});
		});
		if (list.length && !read) { throw tx('nie odczytałem poziomów budynków z tej strony.', 'could not read the building levels from this page.'); }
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

	// ---------- Wybór Pałaców ----------
	// Pałace i wioski to tu numery na listach; cost[p][v] = trasa z wioski v do Pałacu p.
	// Trasa ponad limit liczy się jak bardzo długa (OVER), więc takich zestawów unikamy.
	const OVER = 1e6;
	// liczby „losowe”, ale zawsze te same – ten sam układ wiosek daje ten sam wynik
	const pseudo = n => {
		let x = Math.imul(n + 1, 0x9E3779B1);
		x = Math.imul(x ^ (x >>> 15), 0x85EBCA6B); x = Math.imul(x ^ (x >>> 13), 0xC2B2AE35);
		return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
	};

	// Jak najmniej Pałaców tak, żeby każda wioska miała któryś w zasięgu
	function fewestPalaces(cost, size) {
		const covers = cost.map(row => { const list = []; row.forEach((c, v) => { if (c < OVER) { list.push(v); } }); return list; });
		const near = Array.from({ length: size }, () => []);
		covers.forEach((list, p) => list.forEach(v => near[v].push(p)));
		const count = new Int32Array(size), weight = new Float64Array(size).fill(1), moved = new Int32Array(cost.length);
		// gain[p]: ile (ważonych) wiosek bez Pałacu obejmie p; loss[p]: ile zostałoby bez Pałacu, gdyby p zdjąć
		const gain = Float64Array.from(covers, list => list.length), loss = new Float64Array(cost.length);
		let work = 0;
		const used = new Set(), open = new Set(Array.from({ length: size }, (_, v) => v));
		const only = v => near[v].find(p => used.has(p));
		const add = p => {
			covers[p].forEach(v => {
				if (count[v] === 0) { open.delete(v); work += near[v].length; near[v].forEach(q => { gain[q] -= weight[v]; }); loss[p] += weight[v]; }
				else if (count[v] === 1) { loss[only(v)] -= weight[v]; }
				count[v]++;
			});
			used.add(p);
		};
		const remove = p => {
			used.delete(p); loss[p] = 0;
			covers[p].forEach(v => {
				count[v]--;
				if (count[v] === 0) { open.add(v); work += near[v].length; near[v].forEach(q => { gain[q] += weight[v]; }); }
				else if (count[v] === 1) { loss[only(v)] += weight[v]; }
			});
		};
		// najlepszy z listy; przy remisie ten, którego najdawniej ruszano
		const top = (list, score) => { let b = -1; list.forEach(p => { if (b < 0 || score(p) > score(b) || (score(p) === score(b) && moved[p] < moved[b])) { b = p; } }); return b; };
		// start: po kolei Pałac, który obejmuje najwięcej jeszcze nieobjętych wiosek
		while (open.size) { add(top(cost.map((_, p) => p).filter(p => !used.has(p)), p => gain[p])); }
		let best = [...used];
		// ulepszanie: zdejmij najmniej potrzebny Pałac i dołóż inny tam, gdzie brakuje; wioski, które często zostają bez Pałacu, ważą więcej
		// (najwyżej 12000 kroków; przy setkach Pałaców w zasięgu mniej, żeby strona nie stanęła – wynik nie zależy od szybkości komputera)
		for (let step = 1; step <= 12000 && work < 2e8 && used.size > 1; step++) {
			if (!open.size) {
				if (used.size < best.length) { best = [...used]; }
				const p = top(used, q => -loss[q]); remove(p); moved[p] = step; continue;
			}
			const out = top(used, q => -loss[q]);
			remove(out); moved[out] = step;
			const free = [...open].sort((x, y) => x - y), v = free[Math.floor(pseudo(step) * free.length)];
			const other = near[v].filter(q => q !== out && !used.has(q)), p = other.length ? top(other, q => gain[q]) : out;
			add(p); moved[p] = step;
			open.forEach(u => { weight[u]++; work += near[u].length; near[u].forEach(q => { gain[q]++; }); });
		}
		return !open.size && used.size < best.length ? [...used] : best;
	}

	// Najkrótsze trasy razem przy podanej liczbie Pałaców; first = zestaw na start (może być niepełny)
	function shortestRoutes(cost, size, count, first, between) {
		const all = cost.map((_, p) => p);
		// dokłada po jednym Pałacu tam, gdzie najbardziej skraca trasy
		const fill = start => {
			const set = start.slice(), near = new Float64Array(size).fill(Infinity);
			const take = p => { for (let v = 0; v < size; v++) { if (cost[p][v] < near[v]) { near[v] = cost[p][v]; } } };
			set.forEach(take);
			while (set.length < count) {
				let q = -1, least = Infinity;
				all.forEach(p => {
					if (set.includes(p)) { return; }
					let sum = 0;
					for (let v = 0; v < size; v++) { sum += Math.min(near[v], cost[p][v]); }
					if (sum < least - 1e-9) { least = sum; q = p; }
				});
				set.push(q); take(q);
			}
			return set;
		};
		// zamienia po jednym Pałacu, dopóki trasy razem się skracają
		const improve = start => {
			const set = start.slice(), a = new Float64Array(size), b = new Float64Array(size), owner = new Int32Array(size), loss = new Float64Array(count);
			for (;;) {
				// dla każdej wioski: trasa do jej Pałacu (a) i do drugiego najbliższego (b), gdyby ten pierwszy zniknął
				a.fill(Infinity); b.fill(Infinity);
				set.forEach((p, k) => { const row = cost[p]; for (let v = 0; v < size; v++) { const c = row[v]; if (c < a[v]) { b[v] = a[v]; a[v] = c; owner[v] = k; } else if (c < b[v]) { b[v] = c; } } });
				let saved = 1e-6, out = -1, into = -1;
				const taken = new Set(set);
				all.forEach(q => {
					if (taken.has(q)) { return; }
					const row = cost[q];
					let gain = 0;
					loss.fill(0);
					for (let v = 0; v < size; v++) { const c = row[v]; if (c < a[v]) { gain += a[v] - c; } else { loss[owner[v]] += (c < b[v] ? c : b[v]) - a[v]; } }
					for (let k = 0; k < count; k++) { if (gain - loss[k] > saved) { saved = gain - loss[k]; out = k; into = q; } }
				});
				if (out < 0) { return { set, sum: a.reduce((t, d) => t + d, 0) }; }
				set[out] = into;
			}
		};
		if (count >= all.length) { return all; }
		// kilka różnych początków, wygrywa najlepszy
		const effort = Math.min(1, 3e5 / (size * all.length)) * Math.min(1, 60 / count);
		let best = improve(fill(first));
		const compare = start => { const next = improve(start); if (next.sum < best.sum - 1e-6) { best = next; } };
		for (let i = 1; i <= Math.max(1, Math.round(8 * effort)); i++) {
			compare(i % 2 ? all.slice().sort((x, y) => pseudo(i * 7919 + x) - pseudo(i * 7919 + y)).slice(0, count) : fill([Math.floor(pseudo(i) * all.length)]));
		}
		// najlepszy zestaw jeszcze wiele razy „potrząśnij”: wymień 2–4 sąsiednie Pałace na inne z okolicy i popraw od nowa
		const lists = [], nearby = p => lists[p] || (lists[p] = all.slice().sort((x, y) => between(x, p) - between(y, p) || x - y));
		for (let i = 1; i <= Math.round(150 * effort); i++) {
			const set = best.set.slice(), centre = set[Math.floor(pseudo(i + 500) * count)];
			nearby(centre).filter(p => set.includes(p)).slice(0, 2 + i % 3).forEach((p, n) => {
				const free = nearby(p).filter(q => !set.includes(q)).slice(0, 12);
				if (free.length) { set[set.indexOf(p)] = free[Math.floor(pseudo(i * 7 + n + 900) * free.length)]; }
			});
			compare(set);
		}
		return best.set;
	}

	// Co da dołożenie Pałacu w wiosce c: średnia trasa i ile wiosek będzie tam wysyłać.
	// routes = wioski wysyłające: { v, d: trasa teraz (Infinity = za daleko) }
	function withPalace(routes, c, far) {
		let sum = 0, senders = 0, takes = 0;
		routes.forEach(r => {
			if (r.v.id === c.id) { return; }
			const d = dist(r.v, c);
			if (r.d === Infinity && d > far + 1e-9) { return; }   // nadal za daleko
			if (d < r.d - 1e-9) { takes++; }
			sum += Math.min(d, r.d); senders++;
		});
		return { avg: senders ? sum / senders : 0, takes };
	}
	// Najlepsze miejsca na nowy Pałac: najpierw te, dzięki którym najmniej wiosek zostaje za daleko (outside), potem najkrótsze trasy
	function newPalacePlaces(routes, outside, active, palaces, far, worthIt = () => true) {
		const all = routes.concat(outside.map(v => ({ v, d: Infinity })));
		return active.concat(outside).filter(v => !v.palace && !v.queuedPalace && !palaces.includes(v)).map(c => {
			const missing = Object.keys(PALACE_REQ).filter(k => c[k] < PALACE_REQ[k]).map(k => `${REQ_NAMES[k]} ${c[k]}/${PALACE_REQ[k]}`);
			return Object.assign({ c, left: outside.filter(v => v !== c && dist(v, c) > far + 1e-9).length, missing }, withPalace(all, c, far));
			// miejsce ma sens, gdy ktoś tam wyśle surowce albo gdy sama wioska ma za daleko i bez Pałacu nie bije monet
		}).filter(x => (x.takes > 0 || !palaces.length || outside.includes(x.c)) && worthIt(x)).sort((a, b) => a.left - b.left || a.avg - b.avg || b.takes - a.takes).slice(0, 5);
	}

	function analyse(list, settings) {
		const s = settings, villages = list.slice().sort((a, b) => a.id - b.id);   // wynik nie zależy od sortowania tabeli
		const skip = nameMatcher(s.skip, villages);
		const isPalace = v => v.palace || (s.useQueued && v.queuedPalace);
		const allPalaces = villages.filter(v => isPalace(v) && !skip(v));
		if (!allPalaces.length) {   // bez Pałacu nie ma planu, ale jest rada, gdzie zbudować pierwszy
			if (villages.some(isPalace)) { return { none: true, allSkipped: true, palaces: [], ranking: [], candidates: [] }; }
			return { none: true, palaces: [], ranking: [], candidates: newPalacePlaces([], villages.filter(v => !skip(v)), [], [], s.max ? Infinity : s.far) };
		}
		const byCount = !!s.max;   // podana liczba Pałaców: odległość nie ogranicza, wszystkie wioski biorą udział
		// wioski dalej niż s.far pól od każdego Pałacu nie biorą udziału (np. osobna wyspa)
		const tooFar = byCount ? [] : villages.filter(v => !skip(v) && !isPalace(v) && Math.min(...allPalaces.map(p => dist(v, p))) > s.far + 1e-9);
		const active = villages.filter(v => !skip(v) && !tooFar.includes(v));
		const cost = allPalaces.map(p => Float64Array.from(active, v => { const d = dist(v, p); return !byCount && d > s.far + 1e-9 ? OVER + d : d; }));
		// liczba podana przez gracza albo najmniejsza, która wystarczy przy zadanej odległości; przy tej liczbie najkrótsze trasy
		const first = byCount ? [] : fewestPalaces(cost, active.length);
		const palaces = shortestRoutes(cost, active.length, byCount ? Math.min(s.max, allPalaces.length) : first.length, first, (p, q) => dist(allPalaces[p], allPalaces[q]))
			.map(p => allPalaces[p]);
		const resting = allPalaces.filter(p => !palaces.includes(p));
		const now = assign(active, palaces);
		const ranking = now.groups.map(g => Object.assign(g, { store: groupStorage(g), far: g.senders.reduce((m, x) => Math.max(m, x.d), 0) }))
			.sort((a, b) => b.store - a.store || b.senders.length - a.senders.length || a.palace.id - b.palace.id);
		// gdzie nowy Pałac: miejsca, które pomogą wioskom „za daleko”, albo o ponad 5% lepsze niż każdy wolny Pałac
		const routes = now.groups.flatMap(g => g.senders.map(x => ({ v: x.v, d: x.d })));
		const bestResting = Math.min(Infinity, ...resting.map(p => withPalace(routes, p, s.far).avg));
		const candidates = newPalacePlaces(routes, tooFar, active, palaces, s.far, x => x.left < tooFar.length || x.avg < bestResting * 0.95);
		return { active, tooFar, palaces, resting, now, ranking, candidates };
	}

	// ---------- Panel ----------
	function render(s, villages) {
		$('#' + NS).remove();
		if (!$('#' + NS + '_css').length) {
			$('head').append(`<style id="${NS}_css">#${NS} label{display:inline;margin:0;white-space:nowrap}#${NS} [data-by] label{white-space:normal}#${NS} input[type=text]{vertical-align:middle}
				#${NS} input[type=checkbox]{vertical-align:middle;margin:0 3px 0 0}#${NS} small{color:#5a4a2a}#${NS} td.num{text-align:right;white-space:nowrap}
				@media (max-width:640px){
					#${NS}{max-width:calc(100vw - 14px);box-sizing:border-box;overflow-wrap:break-word}
					#${NS},#${NS} table.vis td,#${NS} table.vis th{font-size:13px;line-height:17px}
					#${NS} table.vis td,#${NS} table.vis th{padding:3px 4px;height:auto}
					#${NS} small{font-size:12px}
					#${NS} input[type=text]{box-sizing:border-box;width:42px!important;height:26px;min-height:0;margin:1px 0;padding:0 5px;font-size:15px}
					#${NS} input[type=radio],#${NS} input[type=checkbox]{width:18px;height:18px;min-width:0;margin:0 4px 0 0;vertical-align:middle}
					#${NS} .${NS}_set td:first-child{width:102px!important}
					#${NS} #${NS}_h,#${NS} #${NS}_min{width:32px!important}
					#${NS} #${NS}_skip{width:100%!important}
					#${NS} #${NS}_skip+small{display:none}
					#${NS} .${NS}_rank td.num{white-space:normal}
				}</style>`);
		}
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small></h3>
				<table class="vis ${NS}_set" style="width:100%">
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
				const key = JSON.stringify([cur.skip, cur.far, byMax() ? max : null, cur.by, cur.useQueued]);
				if (key !== redraw.key) { plan = analyse(villages, Object.assign({}, cur, { max: byMax() ? max : null })); redraw.key = key; }   // „Bonus flagi” nie zmienia planu, tylko tabelę
				const unknown = nameMatcher(cur.skip, villages).unknown;
				$(`#${NS}_out`).html((unknown.length ? `<p style="color:#b00;margin:6px 0 0 0">${tx('Nie znaleziono wioski', 'Village not found')}: ${esc(unknown.join(', '))}</p>` : '') + results(plan, cur));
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
		$(`#${NS}_max`).on('focusout', function () { $(this).val(max || ''); });
		$(`#${NS}_bonus`).on('focusout', function () { $(this).val(Math.max(1, parseInt($(this).val(), 10) || DEFAULTS.bonusMin)); });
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
			${a.candidates.map(x => `<tr><td><b>${esc(x.c.name)}</b> <small>${x.c.x}|${x.c.y}</small></td><td class="num">${x.takes}</td><td class="num">${withTime(x.avg)}</td>
				<td>${x.missing.length ? `<span style="color:#b00">${x.missing.join(', ')}</span>` : `<span style="color:#060">${tx('spełnia', 'met')}</span>`}</td></tr>`).join('')}</table>`;
		if (a.none) {
			return `<p style="margin:8px 0 4px 0">${a.allSkipped ? tx('Wszystkie wioski z Pałacem są pominięte.', 'All villages with an Academy are skipped.') : tx('Nie masz jeszcze Pałacu.', 'You have no Academy yet.')}</p>${a.candidates.length ? `<b>${PLACES_TITLE}</b>${places}` : ''}`;
		}
		const L = a.now.longest;
		return `
			<p style="margin:8px 0 4px 0">${tx('Bij monety w', 'Mint coins in')} <b>${a.palaces.length}</b> ${tx(a.palaces.length === 1 ? 'Pałacu' : 'Pałacach', palacesWord(a.palaces.length))}${a.resting.length ? `, ${a.resting.length === 1 ? tx('pozostały Pałac tylko wysyła surowce', 'the other Academy only sends resources') : tx('pozostałe Pałace tylko wysyłają surowce', 'the other Academies only send resources')}` : ''}.
				${L ? `${tx('Trasa', 'Route')}: ${tx('średnio', 'average')} <b>${withFields(a.now.avg)}</b>, ${tx('najdłużej', 'longest')} <b>${withFields(L.d)}</b> <small>(${esc(L.v.name)} → ${esc(L.p.name)})</small>.` : ''}
				${a.tooFar.length ? `<br>${tx('Za daleko, pomijam', 'Too far, left out')}: <small>${a.tooFar.map(v => v.name).sort((x, y) => x.localeCompare(y, undefined, { numeric: true })).map(esc).join(', ')}</small>` : ''}</p>
			<p style="margin:0 0 4px 0"><a href="#" id="${NS}_bb"><b>[${tx('skopiuj cały plan w BB', 'copy the whole plan as BB code')}]</b></a> ${copyLink(a.ranking.map(g => g.palace), tx('współrzędne Pałaców', 'Academy coordinates'))}</p>
			<div id="${NS}_copybox" style="display:none;margin:2px 0 4px 0"><textarea rows="4" readonly style="width:98%"></textarea><br><small>${tx('Skopiowane do schowka (jeśli przeglądarka pozwoliła).', 'Copied to the clipboard (if the browser allowed it).')}</small></div>
			<div style="overflow-x:auto"><table class="vis ${NS}_rank" style="width:100%">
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
		let villages;
		try { villages = readVillages(); } catch (ex) { notify(`${NAME}: ${typeof ex === 'string' ? ex : ex.message}`, 'ErrorMessage'); return; }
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

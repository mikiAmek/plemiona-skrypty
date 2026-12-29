/*
 * Numerator Wiosek v1.4.0
 * Autor: Mavionis
 *
 * Przegląd wiosek: uruchom skrypt. (Na innym ekranie przenosi do Przeglądu > Produkcja ze wszystkimi wioskami.)
 *
 * Skrypt układa nazwy wiosek według numeracji, np. „Wioska 001”:
 *  - bez podziału – wszystkie wioski po kolei: 001, 002, 003…,
 *  - automatycznie według skupisk – wioski leżące blisko siebie tworzą grupę. Grupa ma własną literę
 *    (A 001…, B 001…) albo, bez liter, własne setki numerów (001…, 101…, 201…),
 *  - albo własne strefy – kontynent, odległość od punktu albo prostokąt współrzędnych.
 * Poprawne nazwy zostają, a nowe wioski dostają pierwszy wolny numer w swojej grupie.
 * Wszystko wynika z obecnych nazw i położenia wiosek – skrypt nie prowadzi osobnego rejestru numerów.
 *
 * Najpierw „Podgląd” (nic się nie zmienia), potem każde kliknięcie „Zmień następną” (albo skrótu)
 * zmienia nazwę JEDNEJ wioski – przyciskiem zmiany nazwy gry. Przed pierwszą zmianą skrypt zapisuje
 * kopię starych nazw, którą można przywrócić. Plan działa tylko w karcie, w której powstał. Skrypt nie łączy się z niczym poza serwerem gry.
 */
(function () {
	'use strict';

	const NAME = 'Numerator Wiosek';
	const VERSION = 'v1.4.0';
	const NS = 'NumeratorWiosek';
	const SAVE_TIMEOUT = 5000;           // ms na potwierdzenie zmiany nazwy przez grę
	const MAX_BACKUPS = 5;               // tyle ostatnich kopii nazw trzymamy
	const LIST_OPEN_MAX = 30;            // dłuższa lista w podglądzie startuje zwinięta i tylko z wioskami do zmiany

	const DEFAULTS = {
		style: 'textnr',     // 'letters' – litera grupy + numer; 'textnr' – tekst + numer; 'nr' – tylko numer; 'same' – ta sama nazwa; 'custom' – własny wzór
		text: 'Wioska',
		pattern: 'Wioska {nr}',
		digits: 3,
		firstLetter: 'A',    // od tej litery zaczynają się nowe grupy
		mode: 'islands',     // 'all' – bez podziału; 'islands' – automatycznie według skupisk; 'rules' – własne strefy
		gap: 10,             // wyspy: maks. odległość między sąsiednimi wioskami (pola)
		rules: '* => 1',
		keep: true,          // true – zostaw istniejące numery; false – przenumeruj od nowa
		origin: 'center',    // kolejność numerów: 'center' – od środka serii; 'point' – od wskazanych współrzędnych
		point: ''            // np. '380|560'
	};

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = (msg, type = 'InfoMessage') => {
		// komunikaty gry wyświetlają HTML, a w treści bywają nazwy wiosek – wstawiamy je jako zwykły tekst
		if (typeof UI !== 'undefined' && UI[type]) { UI[type](esc(msg)); } else { alert(msg); }
	};
	const storageKey = key => `${NS}_${game_data.player.id}_${key}`;
	const storageGet = key => { try { return JSON.parse(localStorage.getItem(storageKey(key))); } catch (e) { return null; } };
	// zwraca true tylko wtedy, gdy zapis naprawdę się udał
	const storageSet = (key, val) => {
		const text = JSON.stringify(val);
		try { localStorage.setItem(storageKey(key), text); return localStorage.getItem(storageKey(key)) === text; } catch (e) { return false; }
	};
	const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const continentOf = v => Math.floor(v.y / 100) * 10 + Math.floor(v.x / 100);
	const letterAt = i => (i < 26 ? '' : letterAt(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + i % 26); // 0 → A, 25 → Z, 26 → AA
	const fmtDate = t => new Date(t).toLocaleString('pl-PL');

	function loadSettings() {
		const s = Object.assign({}, DEFAULTS, storageGet('settings') || {});
		s.digits = Math.min(6, Math.max(1, parseInt(s.digits, 10) || DEFAULTS.digits));
		s.gap = Math.max(1, Number(s.gap) || DEFAULTS.gap);
		if (!['all', 'islands', 'rules'].includes(s.mode)) { s.mode = DEFAULTS.mode; }
		if (!['letters', 'textnr', 'nr', 'same', 'custom'].includes(s.style)) { s.style = DEFAULTS.style; }
		if (!['center', 'point'].includes(s.origin)) { s.origin = DEFAULTS.origin; }
		if (!/^[A-Z]$/.test(s.firstLetter)) { s.firstLetter = DEFAULTS.firstLetter; }
		return s;
	}

	// ---------- Wioski z bieżącej strony przeglądu ----------
	// Współrzędne zapamiętujemy przy pierwszym odczycie – po zmianie nazwy gra może pokazać w etykiecie
	// samą nową nazwę (bez „(x|y) K..”), a wioska nie może wtedy wypaść z listy.
	// Nazwa wioski z etykiety gry. Po zmianie nazwy gra zapisuje nową nazwę przez jQuery .data('text'),
	// a atrybut data-text w HTML zostaje stary – dlatego najpierw .data(), potem atrybut.
	const labelName = label => String(label.data('text') ?? label.attr('data-text') ?? '').trim();

	const coordCache = window[NS + '_coords'] || (window[NS + '_coords'] = {});

	function readVillages() {
		const list = [];
		$('.quickedit-vn').each(function () {
			const el = $(this);
			const id = Number(el.data('id'));
			const label = el.find('.quickedit-label').first();
			const name = labelName(label);
			const text = label.text();
			// współrzędne wioski stoją na końcu etykiety: „Nazwa (380|560) K53”
			const m = text.match(/\((\d{1,3})\|(\d{1,3})\)\s*K\d+\s*$/) || text.match(/(\d{1,3})\|(\d{1,3})(?!.*\d{1,3}\|\d{1,3})/);
			if (id && m && !coordCache[id]) { coordCache[id] = { x: Number(m[1]), y: Number(m[2]) }; } // współrzędne wioski się nie zmieniają
			const c = coordCache[id];
			if (!id || !c) { return; }
			list.push({ id, name, x: c.x, y: c.y, maxLen: Number(el.data('length')) || 32 });
		});
		return list;
	}

	const centerOf = list => ({ x: list.reduce((t, v) => t + v.x, 0) / list.length, y: list.reduce((t, v) => t + v.y, 0) / list.length });

	// ---------- Podział na grupy (wyspy albo strefy) ----------
	// Wyspy: wioski połączone łańcuchem odległości ≤ gap (union-find).
	function islands(villages, gap) {
		const parent = villages.map((_, i) => i);
		const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
		for (let i = 0; i < villages.length; i++) {
			for (let j = i + 1; j < villages.length; j++) {
				if (dist(villages[i], villages[j]) <= gap) { parent[find(i)] = find(j); }
			}
		}
		const map = new Map();
		villages.forEach((v, i) => {
			const r = find(i);
			if (!map.has(r)) { map.set(r, []); }
			map.get(r).push(v);
		});
		return [...map.values()]
			.sort((a, b) => b.length - a.length || Math.min(...a.map(v => v.id)) - Math.min(...b.map(v => v.id)))
			.map((members, i) => ({ label: `Grupa ${i + 1}`, letter: '', start: null, pattern: null, center: centerOf(members), members }));
	}

	// Litery dla skupisk. Skupisko, w którym co najmniej połowa wiosek ma już literę, zatrzymuje swoje litery
	// (po połączeniu dwóch skupisk może mieć dwie). Pozostałe dostają kolejne wolne litery, od największego.
	function letterGroups(clusters, s) {
		const lettered = clusters.map(c => {
			const votes = new Map();
			if (s.keep) {
				c.members.forEach(v => {
					const m = v.name.match(nameRegex(s.pattern, v));
					if (m) { votes.set(m.groups.G, (votes.get(m.groups.G) || []).concat(v)); }
				});
			}
			const lists = [...votes.entries()].sort((a, b) => b[1].length - a[1].length);
			const count = lists.reduce((t, [, list]) => t + list.length, 0);
			if (count * 2 < c.members.length) { return []; }
			// pojedyncza obca litera (np. przejęta wioska „Q 001”) nie tworzy osobnej grupy
			return lists.filter(([, list], i) => i === 0 || list.length > 1);
		});
		const groups = new Map();
		const add = (letter, v) => {
			if (!groups.has(letter)) { groups.set(letter, { label: `Grupa ${letter}`, letter, start: 1, pattern: null, members: [] }); }
			groups.get(letter).members.push(v);
		};
		const used = new Set(lettered.flatMap(lists => lists.map(([letter]) => letter)));
		let next = s.firstLetter.charCodeAt(0) - 65;
		clusters.forEach((c, i) => {
			if (!lettered[i].length) {
				while (used.has(letterAt(next))) { next++; }
				used.add(letterAt(next));
				c.members.forEach(v => add(letterAt(next), v));
				return;
			}
			// wioska bez litery dołącza do najbliższej wioski z literą
			const owners = new Map();
			lettered[i].forEach(([letter, list]) => list.forEach(v => owners.set(v, letter)));
			c.members.forEach(v => {
				if (owners.has(v)) { add(owners.get(v), v); return; }
				let near = null;
				owners.forEach((letter, o) => { if (!near || dist(v, o) < near.d) { near = { letter, d: dist(v, o) }; } });
				add(near.letter, v);
			});
		});
		return [...groups.values()].map(g => Object.assign(g, { center: centerOf(g.members) }))
			.sort((a, b) => a.letter.length - b.letter.length || (a.letter < b.letter ? -1 : 1));
	}

	// Strefy: „obszar => numer początkowy [=> wzór]”, sprawdzane od góry
	function parseRules(text) {
		const rules = [];
		String(text || '').split('\n').forEach((raw, n) => {
			const line = raw.trim();
			if (!line || line.startsWith('#')) { return; }
			const parts = line.split('=>').map(p => p.trim());
			if (parts.length < 2) { throw `Strefa ${n + 1}: brakuje numeru początkowego.`; }
			const start = parseInt(parts[1], 10);
			if (!(start >= 0)) { throw `Strefa ${n + 1}: wpisz numer początkowy, np. 1 albo 101.`; }
			const area = parts[0];
			let m, rule;
			if (area === '*') {
				rule = { test: () => true, center: null, desc: 'pozostałe' };
			} else if ((m = area.match(/^K?(\d{1,2})$/i))) {
				const k = Number(m[1]);
				rule = { test: v => continentOf(v) === k, center: null, desc: `K${k}` };
			} else if ((m = area.match(/^(\d{1,3})\|(\d{1,3})\s+(\d+(?:[.,]\d+)?)$/))) {
				const c = { x: Number(m[1]), y: Number(m[2]) }, r = Number(m[3].replace(',', '.'));
				rule = { test: v => dist(v, c) <= r, center: c, desc: `do ${r} pól od ${c.x}|${c.y}` };
			} else if ((m = area.match(/^(\d{1,3})\|(\d{1,3})\s*[-–\s]\s*(\d{1,3})\|(\d{1,3})$/))) {
				const x1 = Math.min(+m[1], +m[3]), x2 = Math.max(+m[1], +m[3]), y1 = Math.min(+m[2], +m[4]), y2 = Math.max(+m[2], +m[4]);
				rule = { test: v => v.x >= x1 && v.x <= x2 && v.y >= y1 && v.y <= y2, center: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, desc: `${x1}|${y1}–${x2}|${y2}` };
			} else {
				throw `Strefa ${n + 1}: uzupełnij obszar – kontynent (np. 63), punkt i promień albo dwa rogi prostokąta (np. 360|540).`;
			}
			rules.push(Object.assign(rule, { start, pattern: parts.slice(2).join('=>') || null }));
		});
		if (!rules.length) { throw 'Wpisz przynajmniej jedną strefę, np. „* => 1”.'; }
		return rules;
	}

	function zones(villages, rules, first) {
		const groups = rules.map((r, i) => ({ label: `Strefa ${i + 1} (${r.desc})`, letter: letterAt(first + i), start: r.start, pattern: r.pattern, center: r.center, members: [] }));
		const outside = [];
		villages.forEach(v => {
			const i = rules.findIndex(r => r.test(v));
			if (i < 0) { outside.push(v); } else { groups[i].members.push(v); }
		});
		groups.forEach(g => {
			if (!g.center && g.members.length) { g.center = centerOf(g.members); }
		});
		return { groups: groups.filter(g => g.members.length), outside };
	}

	// ---------- Nazwy ----------
	function formatName(pattern, nr, v, digits) {
		return pattern
			.replace(/\{nr\}/g, String(nr).padStart(digits, '0'))
			.replace(/\{K\}/g, 'K' + continentOf(v))
			.replace(/\{x\}/g, String(v.x))
			.replace(/\{y\}/g, String(v.y));
	}

	// Wyrażenie pasujące do nazwy według wzoru: „nr” to numer, „G” to litera grupy
	function nameRegex(pattern, v) {
		return new RegExp('^' + reEsc(pattern)
			.replace('\\{nr\\}', '(?<nr>\\d+)').replace(/\\\{nr\\\}/g, '\\d+')
			.replace('\\{G\\}', '(?<G>[A-Z]{1,2})').replace(/\\\{G\\\}/g, '[A-Z]{1,2}')
			.replace(/\\\{K\\\}/g, 'K' + continentOf(v))
			.replace(/\\\{x\\\}/g, String(v.x))
			.replace(/\\\{y\\\}/g, String(v.y)) + '$');
	}

	// Numer z nazwy, która dokładnie pasuje do wzoru (np. „Wioska 012” → 12)
	function numberFromName(pattern, v, digits) {
		const m = v.name.match(nameRegex(pattern, v));
		const nr = m ? parseInt(m.groups.nr, 10) : null;
		return nr !== null && formatName(pattern, nr, v, digits) === v.name ? nr : null;
	}

	// Numer z nazwy w innym formacie (np. „Wioska 024”, „024 K53”, „Wioska 024 (380|560)” → 24).
	// Kontynent i współrzędne to nie numer wioski, tak samo cyfry przyklejone do tekstu („Brat447”).
	// Ten sam tekst przed numerem muszą mieć co najmniej dwie wioski – inaczej to przypadkowa liczba („Co? Minus 100”).
	// Gdy wszystkie wioski mają dostać jeden wspólny wzór (oneSeries), a „A 001” i „B 001” mają te same numery,
	// zostają numery z liczniejszego tekstu, a reszta dostaje nowe.
	function numbersFromOldNames(villages, oneSeries) {
		const byText = new Map(); // tekst → [[ID wioski, numer], …]
		villages.forEach(v => {
			const m = v.name.replace(/\s*(\(\d+\|\d+\)|\bK\d+\b)/g, '').match(/^(.*\s)?(\d+)$/);
			if (m) { byText.set(m[1] || '', (byText.get(m[1] || '') || []).concat([[v.id, parseInt(m[2], 10)]])); }
		});
		const lists = [...byText.values()].filter(list => list.length > 1).sort((a, b) => b.length - a.length);
		const seen = new Set();
		return new Map(lists.filter(list => {
			if (oneSeries && list.some(([, nr]) => seen.has(nr))) { return false; }
			list.forEach(([, nr]) => seen.add(nr));
			return true;
		}).flat());
	}

	// Wzór nazwy z rodzaju nazwy wybranego w panelu
	function patternOf(s) {
		const text = String(s.text || '').trim();
		if (s.style === 'letters') { return '{G} {nr}'; }
		if (s.style === 'nr') { return '{nr}'; }
		if (s.style === 'textnr') { return (text ? text + ' ' : '') + '{nr}'; }
		if (s.style === 'same') { return text; }
		return s.pattern;
	}

	// Nadaje numery. Najpierw zostają dobre nazwy, potem numery ze starego formatu, na końcu reszta
	// dostaje wolne numery według odległości. known – ID wiosek, które były już w kopii nazw: gdy dwie
	// wioski mają ten sam numer, zostaje on przy starej, a nie przy świeżo przejętej.
	function numberGroups(groups, s, known) {
		const used = new Map(); // zajęte numery, osobno dla każdego wzoru nazwy
		const all = [];
		groups.forEach(g => {
			g.numbers = new Map();
			if (!used.has(g.pattern)) { used.set(g.pattern, new Set()); }
			g.members.forEach(v => all.push({ g, v }));
		});
		// Numery grupy: od jej początku do początku następnej strefy z tym samym wzorem. Gdy strefa ma więcej
		// wiosek niż miejsca, górnej granicy nie ma – inaczej nadmiarowe wioski zmieniałyby numery przy każdym planie.
		groups.forEach(g => {
			const next = Math.min(Infinity, ...groups.filter(o => o.pattern === g.pattern && o.start > g.start).map(o => o.start));
			g.end = g.start === null || g.members.length > next - g.start ? Infinity : next;
		});
		const inRange = (g, nr) => nr >= (g.start ?? 1) && nr < g.end;
		const isFree = (g, nr) => !used.get(g.pattern).has(nr);
		const give = (g, v, nr) => { used.get(g.pattern).add(nr); g.numbers.set(v.id, nr); };

		if (s.keep) {
			all.sort((a, b) => known.has(b.v.id) - known.has(a.v.id));
			all.forEach(({ g, v }) => {
				const nr = numberFromName(g.pattern, v, s.digits);
				if (nr !== null && inRange(g, nr) && isFree(g, nr)) { give(g, v, nr); }
			});
			const oldNumbers = numbersFromOldNames(all.map(a => a.v), used.size === 1);
			all.forEach(({ g, v }) => {
				if (g.numbers.has(v.id) || !oldNumbers.has(v.id)) { return; }
				const nr = oldNumbers.get(v.id);
				const end = g.start === null ? Infinity : g.start + Math.ceil(g.members.length / 100) * 100;
				if (inRange(g, nr) && nr < Math.min(end, Math.pow(10, s.digits)) && isFree(g, nr)) { give(g, v, nr); }
			});
		}

		// Grupy bez litery i bez numeru początkowego mają własne setki: setka należy do grupy, która ma w niej
		// najwięcej wiosek. Gdy grupie zabraknie miejsca, bierze pierwszą setkę, której nikt nie używa.
		const hundreds = new Map(); // setka (0 = 1–100, 1 = 101–200…) → { g, count }
		groups.forEach(g => {
			const counts = new Map();
			g.numbers.forEach(nr => { const h = Math.floor((nr - 1) / 100); counts.set(h, (counts.get(h) || 0) + 1); });
			counts.forEach((count, h) => { if (!hundreds.has(h) || count > hundreds.get(h).count) { hundreds.set(h, { g, count }); } });
		});
		const nextInHundreds = g => {
			const own = [...hundreds.keys()].filter(h => hundreds.get(h).g === g).sort((a, b) => a - b);
			for (const h of own) {
				for (let nr = h * 100 + 1; nr <= h * 100 + 100; nr++) { if (isFree(g, nr)) { return nr; } }
			}
			let h = 0;
			while (hundreds.has(h)) { h++; }
			hundreds.set(h, { g, count: 0 });
			return h * 100 + 1;
		};
		groups.forEach(g => {
			let nr = g.start;
			g.members.forEach(v => {
				if (g.numbers.has(v.id)) { return; }
				if (g.start === null) { give(g, v, nextInHundreds(g)); return; }
				while (!isFree(g, nr)) { nr++; }
				give(g, v, nr);
			});
		});
	}

	function createPlan(villages, s, known = new Set()) {
		if (!villages.length) { throw 'nie znalazłem wiosek na liście – odśwież stronę.'; }
		const row = (v, group, nr, target) => ({ id: v.id, x: v.x, y: v.y, group, nr, old: v.name, target, maxLen: v.maxLen,
			problem: target.length > v.maxLen ? `za długa (maks. ${v.maxLen})` : '' });
		const basePattern = patternOf(s);
		const problemWarnings = rows => {
			const bad = rows.filter(r => r.problem);
			return bad.length ? [`${bad.length} wiosek nie można zmienić (np. „${bad[0].target}”: ${bad[0].problem}).`] : [];
		};
		if (s.style === 'same') {
			// jedna nazwa dla wszystkich – bez numeracji i podziału na grupy
			if (!basePattern) { throw 'Wpisz nazwę dla wszystkich wiosek.'; }
			if (/\{(nr|G)\}/.test(basePattern)) { throw 'Ta sama nazwa nie może zawierać {nr} ani {G} – użyj własnego wzoru.'; }
			const rows = villages.map(v => row(v, 0, null, formatName(basePattern, 0, v, s.digits)));
			return { rows, summary: [{ label: `Ta sama nazwa „${basePattern}”`, count: rows.length }], outside: [], warnings: problemWarnings(rows) };
		}
		s = Object.assign({}, s, { pattern: basePattern });
		if (!/\{nr\}/.test(s.pattern)) { throw 'Wzór nazwy musi zawierać {nr}, np. „Wioska {nr}”.'; }
		const first = s.firstLetter.charCodeAt(0) - 65;
		let groups, outside = [];
		if (s.mode === 'rules') {
			({ groups, outside } = zones(villages, parseRules(s.rules), first));
		} else if (s.mode === 'all') {
			// jedna grupa: wszystkie wioski od 001, od środka całego konta (albo od wskazanego punktu)
			groups = [{ label: 'Wszystkie wioski', letter: s.firstLetter, start: 1, members: villages.slice(), center: centerOf(villages) }];
		} else {
			groups = islands(villages, s.gap);
			if (/\{G\}/.test(s.pattern)) { groups = letterGroups(groups, s); }
		}
		let origin = null;
		if (s.origin === 'point') {
			const m = String(s.point || '').match(/(\d{1,3})\|(\d{1,3})/);
			if (!m) { throw 'Wpisz współrzędne punktu, od którego liczyć numery, np. 380|560.'; }
			origin = { x: Number(m[1]), y: Number(m[2]) };
		}
		groups.forEach(g => {
			if (origin) { g.center = origin; } // numery po kolei od wskazanego punktu
			g.pattern = (g.pattern || s.pattern).replace(/\{G\}/g, g.letter);
			if (!/\{nr\}/.test(g.pattern)) { throw `${g.label}: „Inna nazwa w tej strefie” musi zawierać {nr}, np. „OFF {nr}”.`; }
			g.members.sort((a, b) => dist(a, g.center) - dist(b, g.center) || a.id - b.id);
		});
		numberGroups(groups, s, known);

		const rows = [];
		groups.forEach((g, gi) => g.members.forEach(v => {
			const nr = g.numbers.get(v.id);
			rows.push(row(v, gi, nr, formatName(g.pattern, nr, v, s.digits)));
		}));
		// Nazwa zajęta przez inną wioskę – takiej zmiany nie robimy. Wioska z błędem zostaje przy starej nazwie,
		// a ta może zająć nazwę kolejnej, więc sprawdzamy do skutku.
		for (let again = true; again;) {
			again = false;
			const names = new Map();
			rows.map(r => (r.problem ? r.old : r.target)).concat(outside.map(v => v.name)).forEach(n => names.set(n, (names.get(n) || 0) + 1));
			rows.forEach(r => {
				if (!r.problem && r.old !== r.target && names.get(r.target) > 1) { r.problem = 'nazwa się powtarza'; again = true; }
			});
		}
		// tabela i kolejność zmian: grupa po grupie, numer po numerze
		rows.sort((a, b) => a.group - b.group || a.nr - b.nr);
		const summary = groups.map(g => {
			const nrs = [...g.numbers.values()];
			return { label: g.label, count: g.members.length, from: Math.min(...nrs), to: Math.max(...nrs), center: g.center, fromPoint: !!origin };
		});
		return { rows, summary, outside: outside.map(v => ({ id: v.id, name: v.name, x: v.x, y: v.y })), warnings: problemWarnings(rows) };
	}

	// ---------- Zmiana nazwy jednej wioski (przyciskiem gry) ----------
	const rowsById = () => {
		const map = new Map();
		$('.quickedit-vn').each(function () { map.set(Number($(this).data('id')), $(this)); });
		return map;
	};
	const currentName = el => labelName(el.find('.quickedit-label').first());

	// Do zmiany są tylko wioski, które nadal mają nazwę z podglądu. Zmieniona ręcznie, utracona albo już raz
	// wysłana bez potwierdzenia wioska nie wraca do kolejki – trzeba kliknąć „Podgląd” jeszcze raz.
	const pendingRows = plan => {
		const dom = rowsById();
		return plan.rows.filter(r => !r.problem && !r.tried && r.old !== r.target && dom.has(r.id) && currentName(dom.get(r.id)) === r.old);
	};

	// ---------- Inne karty ----------
	// Strona nie widzi zmian zrobionych w innej karcie, więc po takiej zmianie trzeba ją odświeżyć.
	const TAB = window[NS + '_tab'] || (window[NS + '_tab'] = String(Math.random()));
	function checkOtherTabs() {
		const last = storageGet('lastChange');
		if (last && last.tab !== TAB && last.time > performance.timeOrigin) { throw 'nazwy zmieniono w innej karcie – odśwież stronę.'; }
	}

	// ---------- Kopie nazw ----------
	const loadBackups = () => {
		const list = storageGet('backups');
		return Array.isArray(list) ? list.filter(b => b && b.names) : [];
	};
	// „Nazwy pierwotne”: pierwsza znana nazwa każdej wioski. Nie wypada z historii tak jak zwykłe kopie.
	const loadOriginal = () => { const o = storageGet('original'); return o && o.names ? o : null; };
	const allBackups = () => loadBackups().concat(loadOriginal() || []);
	const knownIds = () => new Set(allBackups().flatMap(b => Object.keys(b.names).map(Number)));

	function saveBackup() {
		const names = {};
		readVillages().forEach(v => { names[v.id] = v.name; });
		const list = loadBackups();
		// im starsza kopia, tym później w tej liście – dlatego najstarsza znana nazwa wygrywa
		const original = Object.assign({}, names, ...list.map(b => b.names), (loadOriginal() || {}).names);
		if (!list.length || JSON.stringify(list[0].names) !== JSON.stringify(names)) { list.unshift({ time: Date.now(), names }); }
		if (!storageSet('original', { original: true, names: original }) || !storageSet('backups', list.slice(0, MAX_BACKUPS))) {
			throw 'nie udało się zapisać kopii nazw (brak miejsca w przeglądarce) – nic nie zmieniono.';
		}
		renderBackupInfo();
	}

	async function renameNext() {
		const plan = window[NS + '_currentPlan'];
		if (!plan) { throw 'najpierw kliknij „Podgląd”.'; }
		checkOtherTabs();
		const r = pendingRows(plan)[0];
		if (!r) { renderProgress(plan); return; }
		if (!plan.backupSaved) { saveBackup(); plan.backupSaved = true; }
		if (!storageSet('lastChange', { tab: TAB, time: Date.now() })) { throw 'brak miejsca w przeglądarce – nic nie zmieniono.'; }
		r.tried = true;
		const el = rowsById().get(r.id);
		el.find('.rename-icon').first().trigger('click');
		const input = el.find('.quickedit-edit input[type=text]').first();
		const button = el.find('.quickedit-edit input[type=button], .quickedit-edit .btn').first();
		if (!input.length || !button.length) { throw 'nie znalazłem pola zmiany nazwy gry – odśwież stronę.'; }
		input.val(r.target);
		button.trigger('click');
		// czekamy, aż gra potwierdzi nową nazwę
		const t0 = Date.now();
		while (Date.now() - t0 < SAVE_TIMEOUT) {
			await new Promise(res => setTimeout(res, 50));
			const row = rowsById().get(r.id);
			if (row && currentName(row) === r.target) {
				storageSet('lastChange', { tab: TAB, time: Date.now() }); // karta odświeżona w trakcie zapisu mogła wczytać starą nazwę
				renderProgress(plan);
				notify(`${NAME}: ${r.old} → ${r.target} (zostało: ${pendingRows(plan).length}).`, 'SuccessMessage');
				return;
			}
		}
		renderProgress(plan);
		throw `gra nie potwierdziła zmiany nazwy „${r.old}” w ${SAVE_TIMEOUT / 1000} s. Skrypt nie wyśle jej ponownie – odśwież stronę i kliknij „Podgląd”.`;
	}

	async function runStep() {
		// przytrzymany klawisz to nadal jedno kliknięcie
		if (window[NS + '_busy'] || window[NS + '_held']) { return; }
		window[NS + '_busy'] = true;
		window[NS + '_usedPress'] = window[NS + '_presses']; // to naciśnięcie jest już zużyte
		try { await renameNext(); }
		catch (ex) { notify(NAME + ': ' + (typeof ex === 'string' ? ex : 'nie udało się zmienić nazwy.'), 'ErrorMessage'); console.error(NAME, ex); }
		finally { window[NS + '_busy'] = false; }
	}

	// ---------- Edytor stref (tabela) <-> zapis tekstowy reguł ----------
	// Strefy trzymamy w ustawieniach jako tekst „obszar => numer [=> wzór]” (ten sam format czyta parseRules),
	// a w panelu pokazujemy je jako tabelę z polami.
	function rulesToZones(text) {
		const out = [];
		String(text || '').split('\n').forEach(raw => {
			const parts = raw.split('=>').map(p => p.trim());
			if (parts.length < 2 || !parts[0]) { return; }
			const area = parts[0], z = { start: parts[1], pattern: parts.slice(2).join('=>') };
			const val = v => (v === '?' ? '' : v);
			let m;
			if (area === '*') { z.type = '*'; }
			else if ((m = area.match(/^K?(\d{0,2})$/i))) { z.type = 'K'; z.k = m[1]; }
			else if ((m = area.match(/^(\S*)\s+(\S*)$/)) && !/-/.test(area)) { z.type = 'R'; z.pt = val(m[1]); z.r = val(m[2]); }
			else if ((m = area.match(/^(\S*)\s*[-–]\s*(\S*)$/))) { z.type = 'P'; z.p1 = val(m[1]); z.p2 = val(m[2]); }
			else { return; }
			out.push(z);
		});
		return out.length ? out : [{ type: '*', start: 1, pattern: '' }];
	}

	function zoneRowHtml(z) {
		const opt = (v, t) => `<option value="${v}" ${z.type === v ? 'selected' : ''}>${t}</option>`;
		const inp = (cls, val, w, ph) => `<input type="text" class="${cls}" value="${esc(val ?? '')}" placeholder="${ph}" style="width:${w}px">`;
		const where = {
			K: `K ${inp('nw-k', z.k, 30, '63')}`,
			R: `do ${inp('nw-r', z.r, 30, '15')} pól od ${inp('nw-pt', z.pt, 60, 'x|y')}`,
			P: `od ${inp('nw-p1', z.p1, 60, 'x|y')} do ${inp('nw-p2', z.p2, 60, 'x|y')}`,
			'*': '<small>wioski, które nie pasują do stref wyżej</small>'
		}[z.type];
		return `<tr class="nw-zone"><td class="nw-no"></td>
			<td><select class="nw-type">${opt('K', 'Kontynent')}${opt('R', 'Odległość od punktu')}${opt('P', 'Prostokąt')}${opt('*', 'Wszystkie pozostałe')}</select></td>
			<td style="white-space:nowrap">${where}</td>
			<td>${inp('nw-start', z.start, 45, '1')}</td>
			<td title="Puste = nazwa z „Rodzaj nazwy” wyżej. Wpisz np. OFF {nr}, żeby wioski z tej strefy miały inną nazwę.">${inp('nw-pat', z.pattern, 95, 'np. OFF {nr}')}</td>
			<td style="white-space:nowrap"><a href="#" class="nw-up" title="wyżej">▲</a> <a href="#" class="nw-down" title="niżej">▼</a> <a href="#" class="nw-del" title="usuń">✕</a></td></tr>`;
	}

	function readZoneRow(tr) {
		const v = cls => String(tr.find('.' + cls).val() ?? '').trim();
		return { type: tr.find('.nw-type').val(), k: v('nw-k'), r: v('nw-r'), pt: v('nw-pt'), p1: v('nw-p1'), p2: v('nw-p2'), start: v('nw-start'), pattern: v('nw-pat') };
	}

	const readZones = () => $(`#${NS}_zones tr.nw-zone`).map(function () { return readZoneRow($(this)); }).get();

	const renumberZones = () => $(`#${NS}_zones tr.nw-zone .nw-no`).each(function (i) { $(this).text(i + 1); });

	function zonesToRules(list) {
		return list.map(z => {
			// puste pola zapisujemy jako „?”, żeby niedokończona strefa nie zmieniła typu po ponownym otwarciu
			const f = v => v || '?';
			const area = { K: 'K' + z.k, R: `${f(z.pt)} ${f(z.r)}`, P: `${f(z.p1)}-${f(z.p2)}`, '*': '*' }[z.type];
			return `${area} => ${z.start}` + (z.pattern ? ` => ${z.pattern}` : '');
		}).join('\n');
	}

	// pokazuje tylko pola potrzebne przy wybranych ustawieniach (wpisane wartości zostają)
	function showFields(s) {
		const same = s.style === 'same';
		const show = (id, on) => $(`#${NS}_${id}`).toggle(on);
		show('textrow', same || s.style === 'textnr');
		show('customhelp', s.style === 'custom');
		show('digitsrow', !same);
		show('letterrow', !same && (/\{G\}/.test(patternOf(s)) || (s.mode === 'rules' && /\{G\}/.test(s.rules))));
		show('groups', !same);
		show('zonebox', s.mode === 'rules');
		show('keepwarn', !s.keep);
	}

	// po zmianie ustawień stary podgląd jest nieważny
	function settingsChanged() {
		const s = readPanel();
		storageSet('settings', s);
		showFields(s);
		window[NS + '_currentPlan'] = null;
		$(`#${NS}_plan`).empty();
		$(`#${NS}_progress`).text('Kliknij „Podgląd”.');
	}

	// ---------- Panel ----------
	function readPanel() {
		const s = Object.assign({}, DEFAULTS);
		s.style = $(`input[name=${NS}_style]:checked`).val() || DEFAULTS.style;
		s.text = String($(`#${NS}_text`).val() ?? s.text).trim();
		s.pattern = String($(`#${NS}_pattern`).val() ?? s.pattern).trim() || DEFAULTS.pattern;
		s.digits = Math.min(6, Math.max(1, parseInt($(`#${NS}_digits`).val(), 10) || DEFAULTS.digits));
		s.firstLetter = $(`#${NS}_first`).val() || DEFAULTS.firstLetter;
		s.mode = $(`input[name=${NS}_mode]:checked`).val() || 'islands';
		s.gap = Math.max(1, Number(String($(`#${NS}_gap`).val() ?? '').replace(',', '.')) || DEFAULTS.gap);
		if ($(`#${NS}_zones`).length) { s.rules = zonesToRules(readZones()); }
		s.keep = $(`input[name=${NS}_keep]:checked`).val() !== 'renumber';
		s.origin = $(`input[name=${NS}_origin]:checked`).val() || 'center';
		s.point = String($(`#${NS}_point`).val() ?? '').trim();
		return s;
	}

	function renderPanel(s) {
		if (!$('#' + NS + '_style').length) {
			$('head').append(`<style id="${NS}_style">#${NS} label{display:inline;margin:0;white-space:nowrap}
				#${NS} input[type=radio]{vertical-align:middle;margin:0 3px 0 0}#${NS} input[type=text]{vertical-align:middle}
				#${NS} .nw-opt{margin:0 0 6px 0;line-height:22px}#${NS} small{color:#5a4a2a}</style>`);
		}
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small></h3>
				<p style="margin:0 0 6px 0"><small>Wiosek na liście: <b>${readVillages().length}</b>. Skrypt numeruje tylko wioski z grupy wybranej w grze – żeby objąć wszystkie, wybierz grupę „wszystkie”.</small></p>
				<details id="${NS}_settings" open><summary style="cursor:pointer"><b>Ustawienia</b></summary>
				<table class="vis" style="width:100%">
					<tr><th colspan="2">Nazwy</th></tr>
					<tr><td style="width:120px;vertical-align:top">Rodzaj nazwy</td><td>
						<div class="nw-opt"><label><input type="radio" name="${NS}_style" value="letters" ${s.style === 'letters' ? 'checked' : ''}> <b>Litera grupy + numer</b></label> – np. A 001, A 002… i B 001, B 002…</div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_style" value="textnr" ${s.style === 'textnr' ? 'checked' : ''}> <b>Tekst + numer</b></label> – np. Wioska 001, Wioska 002…</div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_style" value="nr" ${s.style === 'nr' ? 'checked' : ''}> <b>Tylko numer</b></label> – np. 001, 002…</div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_style" value="same" ${s.style === 'same' ? 'checked' : ''}> <b>Ta sama nazwa dla wszystkich</b></label> – bez numerów</div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_style" value="custom" ${s.style === 'custom' ? 'checked' : ''}> <b>Własny wzór</b></label>
							<input type="text" id="${NS}_pattern" value="${esc(s.pattern)}" style="width:180px">
							<div id="${NS}_customhelp"><small>w nawiasy { } skrypt wstawia dane wioski: {nr} numer, {G} litera grupy, {K} kontynent, {x} {y} współrzędne<br>
								np. „{nr} {K}” → 001 K53, „OFF {nr}” → OFF 001, „{nr} ({x}|{y})” → 001 (380|560); nazwa maks. 32 znaki</small></div></div></td></tr>
					<tr id="${NS}_textrow"><td>Tekst</td><td><input type="text" id="${NS}_text" value="${esc(s.text)}" style="width:150px">
						<small>– do „Tekst + numer” i „Ta sama nazwa dla wszystkich”</small></td></tr>
					<tr id="${NS}_letterrow"><td>Pierwsza litera</td><td><select id="${NS}_first">${Array.from({ length: 26 }, (_, i) => `<option ${letterAt(i) === s.firstLetter ? 'selected' : ''}>${letterAt(i)}</option>`).join('')}</select>
						<small>– dalej kolejne, po Z jest AA. Grupy, które mają już litery, zmienią je tylko przy „Zmień wszystko od nowa”.</small></td></tr>
					<tr id="${NS}_digitsrow"><td>Cyfr numeru</td><td><input type="text" id="${NS}_digits" value="${s.digits}" style="width:30px">
						<small>– 3 → 001, 002…; 2 → 01, 02…; 1 → 1, 2…</small></td></tr>
					<tbody id="${NS}_groups"><tr><th colspan="2">Grupy wiosek <small style="font-weight:normal">– wioski w różnych miejscach mogą mieć osobne numery, np. 001… i 101…</small></th></tr>
					<tr><td style="vertical-align:top">Podział</td><td>
						<div class="nw-opt"><label><input type="radio" name="${NS}_mode" value="all" ${s.mode === 'all' ? 'checked' : ''}> <b>Bez podziału</b></label> – wszystkie wioski po kolei: 001, 002, 003…</div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_mode" value="islands" ${s.mode === 'islands' ? 'checked' : ''}> <b>Automatycznie według skupisk</b></label>
							– wioski, między którymi jest najwyżej <input type="text" id="${NS}_gap" value="${s.gap}" style="width:35px"> pól, to jedna grupa
							<br><small>z literą: każda grupa ma swoją literę i numery od 001; bez litery: każda ma swoje setki, np. 001…, 101…, 201…</small></div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_mode" value="rules" ${s.mode === 'rules' ? 'checked' : ''}> <b>Własne strefy</b></label>
							<small>– sam wybierasz obszary i numer początkowy; wioska trafia do pierwszej pasującej strefy (od góry), „Wszystkie pozostałe” zostaw na końcu</small>
							<div id="${NS}_zonebox"><div style="overflow-x:auto"><table class="vis" id="${NS}_zones" style="width:100%;margin-top:3px">
								<tr><th>#</th><th>Obszar</th><th>Gdzie</th><th>Od numeru</th><th>Inna nazwa w tej strefie <small>(opcjonalnie)</small></th><th></th></tr>
								${rulesToZones(s.rules).map(zoneRowHtml).join('')}
							</table></div>
							<a href="#" id="${NS}_addzone">+ dodaj strefę</a></div></div>
					</td></tr>
					<tr><td style="vertical-align:top">Kolejność</td><td>
						<div class="nw-opt"><label><input type="radio" name="${NS}_origin" value="center" ${s.origin === 'center' ? 'checked' : ''}> od środka grupy / strefy</label></div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_origin" value="point" ${s.origin === 'point' ? 'checked' : ''}> od współrzędnych</label>
							<input type="text" id="${NS}_point" value="${esc(s.point || (game_data.village.x + '|' + game_data.village.y))}" style="width:70px">
							<small>– najbliższa wioska dostaje pierwszy numer w grupie, dalej coraz dalsze</small></div>
					</td></tr>
					<tr><th colspan="2">Obecne nazwy wiosek</th></tr>
					<tr><td colspan="2">
						<div class="nw-opt"><label><input type="radio" name="${NS}_keep" value="keep" ${s.keep ? 'checked' : ''}> <b>Zostaw obecne numery</b></label>
							<br><small>zmieniają się tylko nowe wioski i te z inną nazwą – dostają pierwszy wolny numer w swojej grupie (nie zawsze zgodny z kolejnością)</small></div>
						<div class="nw-opt"><label><input type="radio" name="${NS}_keep" value="renumber" ${s.keep ? '' : 'checked'}> <b>Zmień wszystko od nowa</b></label>
							<br><small>numery ściśle według kolejności wyżej – nowa wioska wchodzi na swoje miejsce, a dalsze przesuwają się o jeden</small>
							<div id="${NS}_keepwarn" class="nw-warn" style="color:#b00;font-weight:bold">⚠ To może zmienić nazwy wielu wiosek. Sprawdź w Podglądzie, ile jest „Do zmiany”.</div></div>
					</td></tr></tbody>
				</table></details>
				<div style="margin-top:6px">
					<input type="button" class="btn" id="${NS}_preview" value="Podgląd">
					<input type="button" class="btn" id="${NS}_next" value="Zmień następną">
					<input type="button" class="btn" id="${NS}_restore" value="Przywróć nazwy z kopii">
					<span id="${NS}_progress" style="margin-left:8px"></span>
				</div>
				<div id="${NS}_backup" style="margin-top:4px"></div>
				<div id="${NS}_plan" style="margin-top:6px"></div>
			</div>`);
		$('#' + NS).on('input change', 'input, select', e => { if ($(e.target).closest(`#${NS}_settings`).length) { settingsChanged(); } });
		// kliknięcie w pole wybiera opcję, do której należy
		const pick = (field, name, value) => $('#' + NS).on('focus', `#${NS}_${field}`, () => {
			const radio = $(`input[name=${NS}_${name}][value=${value}]`);
			if (!radio.is(':checked')) { radio.prop('checked', true); settingsChanged(); }
		});
		pick('pattern', 'style', 'custom');
		pick('point', 'origin', 'point');
		pick('gap', 'mode', 'islands');
		// edytor stref: każda zmiana w tabeli włącza „Własne strefy”
		const zonesChanged = () => { $(`input[name=${NS}_mode][value=rules]`).prop('checked', true); renumberZones(); settingsChanged(); };
		$('#' + NS).on('focus', `#${NS}_zones input, #${NS}_zones select`, () => $(`input[name=${NS}_mode][value=rules]`).prop('checked', true));
		$('#' + NS).on('change', `#${NS}_zones select`, function () {
			const tr = $(this).closest('tr');
			tr.replaceWith(zoneRowHtml(Object.assign(readZoneRow(tr), { type: $(this).val() })));
			zonesChanged();
		});
		$('#' + NS).on('click', `#${NS}_addzone`, e => {
			e.preventDefault();
			const rows = $(`#${NS}_zones tr.nw-zone`);
			const last = rows.last();
			const zone = { type: 'R', pt: '', r: 15, start: rows.length * 100 + 1, pattern: '' };
			// nowa strefa przed „Wszystkie pozostałe”, żeby tamta została na końcu
			if (last.length && readZoneRow(last).type === '*') { last.before(zoneRowHtml(zone)); } else { $(`#${NS}_zones`).append(zoneRowHtml(zone)); }
			zonesChanged();
		});
		$('#' + NS).on('click', `#${NS}_zones .nw-up, #${NS}_zones .nw-down, #${NS}_zones .nw-del`, function (e) {
			e.preventDefault();
			const tr = $(this).closest('tr');
			if ($(this).hasClass('nw-up')) { tr.prev('tr.nw-zone').before(tr); }
			else if ($(this).hasClass('nw-down')) { tr.next('tr.nw-zone').after(tr); }
			else { tr.remove(); }
			zonesChanged();
		});
		$('#' + NS).on('click', `#${NS}_preview`, () => {
			try {
				checkOtherTabs();
				startPlan(createPlan(readVillages(), readPanel(), knownIds()));
			} catch (ex) {
				window[NS + '_currentPlan'] = null;
				$(`#${NS}_plan`).empty();
				notify(NAME + ': ' + (typeof ex === 'string' ? ex : 'błąd obliczeń.'), 'ErrorMessage');
				console.error(NAME, ex);
			}
		});
		$('#' + NS).on('click', `#${NS}_next`, runStep);
		$('#' + NS).on('click', `#${NS}_restore`, () => {
			const backup = allBackups()[Number($(`#${NS}_backupsel`).val()) || 0];
			if (!backup) { notify(`${NAME}: brak kopii – powstaje przy pierwszej zmianie nazwy.`, 'ErrorMessage'); return; }
			try { checkOtherTabs(); } catch (ex) { notify(`${NAME}: ${ex}`, 'ErrorMessage'); return; }
			const rows = readVillages().filter(v => backup.names[v.id])
				.map(v => ({ id: v.id, x: v.x, y: v.y, group: 0, nr: null, old: v.name, target: backup.names[v.id], problem: '', maxLen: v.maxLen }));
			startPlan({ rows, summary: [{ label: backupLabel(backup), count: rows.length }], outside: [], warnings: [], backupSaved: true });
		});
		renumberZones();
		renderBackupInfo();
		showFields(s);
	}

	// Plan trzymamy w pamięci karty, nie w przeglądarce – inna karta nie może go podmienić.
	function startPlan(plan) {
		plan.total = pendingRows(plan).length;
		window[NS + '_currentPlan'] = plan;
		$(`#${NS}_settings`).prop('open', false);
		renderPlan(plan);
	}

	const backupLabel = b => (b.original ? 'Nazwy pierwotne' : `Kopia z ${fmtDate(b.time)}`);

	function renderBackupInfo() {
		const list = allBackups();
		$(`#${NS}_backup`).html(list.length
			? `<small>Kopia starych nazw do przywrócenia: <select id="${NS}_backupsel">${list.map((b, i) =>
				`<option value="${i}">${backupLabel(b)} (${Object.keys(b.names).length} wiosek)</option>`).join('')}</select>
				– <a href="#" id="${NS}_showbackup">pokaż</a></small><div id="${NS}_backuptext"></div>`
			: '<small>Kopia starych nazw powstanie automatycznie przy pierwszej zmianie.</small>');
		$(`#${NS}_showbackup`).on('click', e => {
			e.preventDefault();
			const backup = list[Number($(`#${NS}_backupsel`).val()) || 0];
			$(`#${NS}_backuptext`).html(`<textarea rows="3" style="width:95%" readonly>${esc(JSON.stringify(backup))}</textarea>
				<br><small>Skopiuj i zachowaj u siebie (np. w Notatkach) – na wypadek wyczyszczenia przeglądarki.</small>`);
		});
	}

	function renderPlan(plan) {
		const villages = readVillages().length;
		const total = Number(game_data.player.villages);
		const pending = pendingRows(plan);
		const pendingIds = new Set(pending.map(r => r.id));
		const summary = plan.summary.map(g => g.from !== undefined
			? `<li><b>${esc(g.label)}</b>: ${g.count} wiosek, numery ${g.from}–${g.to}${g.center ? `, ${g.fromPoint ? 'liczone od' : 'środek ok.'} ${Math.round(g.center.x)}|${Math.round(g.center.y)}` : ''}</li>`
			: `<li><b>${esc(g.label)}</b>: ${g.count} wiosek</li>`).join('');
		const rows = plan.rows.map(r => `<tr data-row="${r.id}"${pendingIds.has(r.id) || r.problem ? '' : ' class="nw-same" style="opacity:.55"'}>
			<td>${r.x}|${r.y}</td><td>${esc(r.old)}</td><td><b>${esc(r.target)}</b></td>
			<td>${r.problem ? `<span style="color:#b00">${esc(r.problem)}</span>` : pendingIds.has(r.id) ? 'do zmiany' : 'bez zmian'}</td></tr>`).join('');
		$(`#${NS}_plan`).html(`
			<ul style="margin:4px 0 4px 18px;padding:0">${summary}</ul>
			${plan.outside.length ? `<p><small>Poza strefami (bez zmian): ${plan.outside.map(v => esc(v.name)).join(', ')}</small></p>` : ''}
			${total > villages ? `<p style="color:#b00"><b>Uwaga:</b> widać ${villages} z ${total} wiosek. Numery mogą się powtórzyć z niewidocznymi – wybierz w grze grupę „wszystkie”.</p>` : ''}
			${plan.warnings.map(w => `<p style="color:#b00"><b>Uwaga:</b> ${esc(w)}</p>`).join('')}
			<p>Do zmiany: <b>${pending.length}</b> z ${plan.rows.length}. Każde kliknięcie „Zmień następną” (albo skrótu) zmienia jedną wioskę.</p>
			<details id="${NS}_list" ${plan.rows.length <= LIST_OPEN_MAX ? 'open' : ''}>
				<summary style="cursor:pointer"><b>Lista wiosek</b> (${plan.rows.length}) – pokaż / ukryj</summary>
				<label style="display:block;margin:4px 0"><input type="checkbox" id="${NS}_onlychanged" ${plan.rows.length > LIST_OPEN_MAX ? 'checked' : ''}> pokaż tylko do zmiany</label>
				<div style="max-height:320px;overflow:auto"><table class="vis" style="width:100%" id="${NS}_listtable">
					<tr><th>Wioska</th><th>Obecna nazwa</th><th>Nowa nazwa</th><th>Stan</th></tr>${rows}</table></div>
			</details>`);
		const filter = () => $(`#${NS}_listtable tr.nw-same`).toggle(!$(`#${NS}_onlychanged`).is(':checked'));
		$(`#${NS}_onlychanged`).on('change', filter);
		filter();
		renderProgress(plan);
	}

	function renderProgress(plan) {
		const pending = pendingRows(plan);
		const dom = rowsById();
		const isDone = r => dom.has(r.id) && currentName(dom.get(r.id)) === r.target;
		const failed = plan.rows.filter(r => r.tried && !isDone(r));
		plan.rows.filter(r => r.tried).forEach(r => {
			$(`#${NS}_listtable tr[data-row=${r.id}] td:last-child`).text(isDone(r) ? 'zmieniona' : 'brak potwierdzenia');
		});
		const next = pending[0];
		$(`#${NS}_progress`).html((next
			? `Następna: ${next.x}|${next.y} ${esc(next.old)} → <b>${esc(next.target)}</b>. Zostało: <b>${pending.length}</b> z ${plan.total}.`
			: '<b>Nie ma więcej zmian w tym planie.</b>')
			+ (failed.length ? ` <span style="color:#b00">Bez potwierdzenia: ${failed.length}.</span>` : ''));
	}

	// ---------- Start ----------
	try {
		if (typeof game_data === 'undefined') { notify(`${NAME}: uruchom skrypt w grze.`); return; }

		const url = location.href;
		const onOverview = /[?&]screen=overview_villages(&|$)/.test(url) && $('.quickedit-vn').length > 0;
		if (!onOverview || !/[?&]page=-1(&|$)/.test(url)) {
			const t = game_data.player.sitter && Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '';
			const group = (url.match(/[?&]group=(\d+)/) || [])[1];
			location.href = `/game.php?village=${game_data.village.id}${t}&screen=overview_villages&mode=prod&page=-1${group ? '&group=' + group : ''}`;
			return;
		}
		if ($('#' + NS).length) {
			// panel jest otwarty – skrót działa jak „Zmień następną”
			// Gra potrafi wykonać skrót dwa razy po jednym naciśnięciu, więc każda zmiana wymaga nowego naciśnięcia.
			if (window[NS + '_usedPress'] === window[NS + '_presses']) { return; }
			window[NS + '_usedPress'] = window[NS + '_presses'];
			runStep();
			return;
		}
		// klawisz przytrzymany (powtarzany przez system) nie uruchamia kolejnych zmian
		window[NS + '_presses'] = window[NS + '_usedPress'] = 0;
		// Liczymy tylko to, co może uruchomić skrót: cyfry (gra pozwala przypisać skrót do 0–9) i kliknięcia w pasek skrótów.
		window.addEventListener('keydown', e => {
			window[NS + '_held'] = e.repeat;
			if (!e.repeat && /^\d$/.test(e.key)) { window[NS + '_presses']++; }
		}, true);
		window.addEventListener('pointerdown', e => { if ($(e.target).closest('#quickbar_contents').length) { window[NS + '_presses']++; } }, true);
		['keyup', 'blur'].forEach(type => window.addEventListener(type, () => { window[NS + '_held'] = false; }, true));
		renderPanel(loadSettings());
	} catch (ex) {
		notify(NAME + ' ' + VERSION + ': błąd – ' + (ex && ex.message ? ex.message : ex), 'ErrorMessage');
		console.error(NAME, ex);
	}
})();

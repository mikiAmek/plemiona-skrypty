/*
 * Planer v2.6.0
 * Autor: Mavionis
 *
 * Uruchom na stronie informacji o wiosce celu albo w oknie własnej wioski (Przegląd wioski) – wtedy celem jest ta
 * wioska i tryb ustawia się na Klin. W Klinie ataki widoczne na stronie (okno własnej wioski albo rozkazy na stronie
 * wioski, np. udostępnione przez plemię) są listą do kliknięcia (kareta = ataki co ≤ 1 s, z tej samej wioski, jeśli ją widać).
 *
 * Dwa tryby:
 *  - Atak: z każdej wioski off na ustawioną godzinę – sam off albo kareta (off + 3, 4, 5 albo ile chcesz szlachciców
 *    z tej samej wioski, wysłane razem; 1. szlachcic idzie w offie, pozostali z eskortą odejmowaną od offa;
 *    odstępy ms między nimi ustala gra),
 *  - Klin: wojsko (ofensywne, defensywne, wszystkie albo własne) z każdej wioski wchodzi pomiędzy grube –
 *    na godzinę ostatniego grubego z karety wroga.
 * Wojska w domu ze wszystkich wiosek wybranej grupy (Przegląd > Wojska, wszystkie strony), dokładny zegar gry
 * (milisekundy), czas podróży zaokrąglany do pełnej sekundy jak w grze, eskorta każdego szlachcica
 * (domyślnie 20 toporników + 20 LK, można dodać własne jednostki) odejmowana od wojsk wioski. Wojska w offie jednym kliknięciem:
 * ofensywne (domyślnie), defensywne, wszystkie albo własny wybór. Link otwiera Plac z wpisanymi wojskami –
 * atak klikasz sam. Rozpiska BB: off i jego szlachcice w jednym wierszu.
 * Wejście: dwa okienka – data (domyślnie dzisiaj, sama przechodzi na jutro, gdy godzina już minęła) i godzina.
 * W Klinie godzina wpisuje się sama z karety widocznej na stronie albo po wklejeniu ataków: środek między dwoma ostatnimi
 * szlachcicami karety (ataki co ≤ 1 s); bez karety – godzina ostatniego ataku. Inną przerwę w karecie wybierasz kliknięciem.
 * Lista pokazuje tylko wioski, które zdążą na podaną godzinę; gdy czas wysyłki minie, wiersz po minucie znika.
 * Jedna linia na wioskę, najbliższa wysyłka na górze; otwarte ataki są odhaczane (skrypt nie wie, czy atak naprawdę wysłano).
 * Teksty: po polsku na polskich światach, po angielsku na pozostałych.
 * Skrypt niczego nie wysyła ani nie klika. Zapytania: Przegląd wojsk i prędkości jednostek (interface.php) z serwera gry.
 */
(function () {
	'use strict';

	const PL = typeof game_data !== 'undefined' && /^pl(?:[_-]|$)/i.test(game_data.locale || game_data.market || '');
	const tx = (pl, en) => (PL ? pl : en);
	const NAME = tx('Planer', 'Attack Planner (Planer)');
	const VERSION = 'v2.6.0';
	const NS = 'PlanerAtakow';
	const UNITS = ['spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult', 'knight', 'snob'];
	const TROOPS = UNITS.filter(n => n !== 'snob');   // szlachciców ustawia osobne pole z liczbą
	const POP = { spear: 1, sword: 1, axe: 1, archer: 1, spy: 2, light: 4, marcher: 5, heavy: 6, ram: 5, catapult: 8, knight: 10, snob: 100 };
	const LABEL = tx(
		{ spear: 'Pik', sword: 'Miecz', axe: 'Top', archer: 'Łuk', spy: 'Zw', light: 'LK', marcher: 'ŁnK', heavy: 'CK', ram: 'Tar', catapult: 'Kat', knight: 'Ryc', snob: 'Szl' },
		{ spear: 'Spear', sword: 'Sword', axe: 'Axe', archer: 'Archer', spy: 'Scout', light: 'LC', marcher: 'MA', heavy: 'HC', ram: 'Ram', catapult: 'Cat', knight: 'Paladin', snob: 'Noble' });
	const UNIT_NAME = tx(
		{ spear: 'Pikinier', sword: 'Miecznik', axe: 'Topornik', archer: 'Łucznik', spy: 'Zwiadowca', light: 'Lekki kawalerzysta', marcher: 'Łucznik na koniu', heavy: 'Ciężki kawalerzysta', ram: 'Taran', catapult: 'Katapulta', knight: 'Rycerz', snob: 'Szlachcic' },
		{ spear: 'Spear fighter', sword: 'Swordsman', axe: 'Axeman', archer: 'Archer', spy: 'Scout', light: 'Light cavalry', marcher: 'Mounted archer', heavy: 'Heavy cavalry', ram: 'Ram', catapult: 'Catapult', knight: 'Paladin', snob: 'Nobleman' });
	const DEFAULTS = {
		mode: 'atak', landing: '', nobles: 4, reserve: 0, escortFirst: { axe: 100, light: 100 }, escort: { axe: 20, light: 20 }, minPop: 0, group: '0', preset: 'off',
		offUnits: ['axe', 'light', 'marcher', 'heavy', 'ram', 'catapult'], own: { own1: null, own2: null }, byMode: {}
	};

	const ESCORT_UNITS = ['spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult'];

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = (msg, type = 'InfoMessage') => {
		if (typeof UI !== 'undefined' && UI[type]) { UI[type](esc(msg)); } else { alert(msg); }
	};
	const storageKey = key => `${NS}_${game_data.world}_${game_data.player.id}_${key}`;
	const storageGet = key => { try { return JSON.parse(localStorage.getItem(storageKey(key))); } catch (e) { return null; } };
	const storageSet = (key, val) => { try { localStorage.setItem(storageKey(key), JSON.stringify(val)); } catch (e) { /* brak miejsca */ } };
	const fields = d => tx(`${d.toFixed(1).replace('.', ',')} pola`, `${d.toFixed(1)} fields`);
	const pad = (n, l = 2) => String(n).padStart(l, '0');
	const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? n : d; };

	// Zegar gry: Timing.getCurrentServerTime() to dokładny czas serwera (ms od 1970, UTC).
	// Godziny pokazujemy w czasie serwera: UTC + server_utc_diff.
	const utcDiff = () => (typeof server_utc_diff !== 'undefined' ? Number(server_utc_diff) : 3600) * 1000;
	const nowMs = () => (typeof Timing !== 'undefined' && Timing.getCurrentServerTime ? Timing.getCurrentServerTime() : Date.now());
	function fmtTime(ms, withDate) {
		const d = new Date(ms + utcDiff());
		const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}:${pad(d.getUTCMilliseconds(), 3)}`;
		return withDate ? `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${t}` : t;
	}
	// „27.11 20:15:30:250” – do tabeli (rozkazy na dalekie cele wychodzą nawet dzień wcześniej)
	const fmtShort = ms => fmtTime(ms, true).replace(/\.\d{4} /, ' ');
	// „27.11.2026 20:15:30:250” (czas serwera) → ms; milisekundy opcjonalne
	function parseLanding(text) {
		const m = String(text).trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})(?:[:.,](\d{1,3}))?$/);
		if (!m) { return null; }
		const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0;
		return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6], ms) - utcDiff();
	}
	// „27.11.2026 20:15:30:250” ↔ ['27.11.2026', '20:15:30:250']
	const splitLanding = text => { const m = String(text || '').trim().match(/^(\S+)\s+(\S+)$/); return m ? [m[1], m[2]] : ['', String(text || '').trim()]; };
	const todayStr = (plusDays = 0) => fmtTime(nowMs() + plusDays * 86400000, true).slice(0, 10);

	// ---------- Czas z ataków (kareta) ----------
	// wiersz: „… (416|471) K44 … Czas przybycia: 19.11.26 10:22:55:237 …” – zwykły tekst albo z linkami [..](..)
	const INCOMING_RE = /(?:\(|\[coord\])(\d{1,3}\|\d{1,3})(?:\)|\[\/coord\])[^\n]*?(?:Czas przybycia|Arrival(?: time)?):\s*(\d{2})\.(\d{2})\.(\d{2,4})\s+(\d{1,2}):(\d{2}):(\d{2})[:.,](\d{1,3})/;
	const KARETA_GAP_MS = 1000;
	// „dzisiaj o 09:40:55:249”, „jutro o …”, „dnia 28.11. o …” (EN: „today at …”, „tomorrow at …”, „on 28.11. at …”) → „28.11.2026 09:40:55:249”
	const RELATIVE_RE = /(dzisiaj|today|jutro|tomorrow|(?:dnia|on) (\d{1,2})\.(\d{1,2})\.?)\s*(?:o|at)\s*(\d{1,2}):(\d{2}):(\d{2}):?(\d{0,3})/i;
	function relativeTime(txt) {
		const m = txt.match(RELATIVE_RE);
		if (!m) { return null; }
		const word = m[1].toLowerCase();
		let date = word === 'dzisiaj' || word === 'today' ? todayStr() : word === 'jutro' || word === 'tomorrow' ? todayStr(1) : '';
		if (!date) {   // „dnia 01.01.” oglądane 31.12 to już następny rok
			const y = Number(todayStr().slice(6));
			date = `${pad(m[2])}.${pad(m[3])}.${y}`;
			if (parseLanding(`${date} 23:59:59`) < nowMs() - 86400000) { date = `${pad(m[2])}.${pad(m[3])}.${y + 1}`; }
		}
		return `${date} ${pad(m[4])}:${m[5]}:${m[6]}:${(m[7] || '').padEnd(3, '0')}`;
	}
	// jeden wklejony atak → { coords: wioska atakująca, text: godzina }; Przegląd > Przybywające (cel, potem pochodzenie) albo prośba o wsparcie
	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	// angielska data z prośby o wsparcie: „Dec 29, 2026  15:51:55:755” → „29.12.2026 15:51:55:755”
	const plainDate = line => String(line).replace(/\b([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})/g, (all, mon, day, year) => {
		const i = MONTHS.indexOf(mon);
		return i < 0 ? all : `${pad(day)}.${pad(i + 1)}.${year}`;
	});
	function parseIncoming(raw) {
		const line = plainDate(raw);
		const m = line.match(INCOMING_RE);
		if (m) {
			const year = m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
			return { coords: m[1], text: `${m[2]}.${m[3]}.${year} ${pad(m[5])}:${m[6]}:${m[7]}:${m[8].padEnd(3, '0')}` };
		}
		const text = relativeTime(line), all = line.match(/\(\d{1,3}\|\d{1,3}\)/g);
		return text && all ? { coords: all[all.length - 1].slice(1, -1), target: all.length > 1 ? all[0].slice(1, -1) : '', text } : null;
	}
	// zwraca { text: „19.11.2026 10:22:55:237”, kareta: bool } – ostatni gruby z karety, a bez karety ostatni atak; albo null
	// (gdy wiersz podaje cel, bierzemy tylko ataki na tę wioskę)
	function lastNobleFromLines(lines, target) {
		const cmds = lines.map(parseIncoming).filter(c => c && (!c.target || c.target === `${target.x}|${target.y}`)).map(c => Object.assign(c, { t: parseLanding(c.text) })).filter(c => c.t !== null).sort((a, b) => a.t - b.t);
		// atak należy do karety, gdy wchodzi ≤ 1 s po poprzednim z tej samej wioski; bierzemy ostatni taki
		let last = null, before = null;
		cmds.forEach((c, i) => {
			const prev = cmds.slice(0, i).reverse().find(p => p.coords === c.coords);
			if (prev && c.t - prev.t <= KARETA_GAP_MS) { last = c; before = prev; }
		});
		if (last) { return { text: betweenNobles(before, last), kareta: true }; }
		return cmds.length ? { text: cmds[cmds.length - 1].text, kareta: false } : null;
	}
	// ataki widoczne na bieżącej stronie – czytane dopiero po uruchomieniu skryptu, wybór godziny kliknięciem
	//  - okno własnej wioski: widżet „Wojska przybywające” („dzisiaj o 09:40:55:249”, „jutro o …”, „dnia 28.11. o …”),
	//  - strona wioski: wiersze „… (416|471) K44 … Czas przybycia: 19.11.26 10:22:55:237 …”.
	function readPageIncomings() {
		const list = [];
		$('#commands_incomings tr.command-row').each(function () {
			if (!$(this).find('img[src*="/command/attack"]').length) { return; }   // tylko ataki, bez wsparć
			const txt = $(this).find('td').eq(1).text().replace(/\s+/g, ' ').trim();
			const text = relativeTime(txt);
			if (!text) { return; }
			const t = parseLanding(text);
			if (t !== null) { list.push({ t, text, key: '', name: $.trim($(this).find('.quickedit-label').text()) }); }
		});
		$('#content_value tr').each(function () {
			if ($(this).find('tr').length || $(this).closest('#commands_incomings').length) { return; }   // tylko najniższe wiersze
			const line = plainDate($(this).text().replace(/\s+/g, ' '));
			if (!INCOMING_RE.test(line)) { return; }
			const { coords, text } = parseIncoming(line);
			const t = parseLanding(text);
			if (t !== null) { list.push({ t, text, key: coords, name: coords }); }
		});
		list.sort((a, b) => a.t - b.t);
		// kareta: ataki co ≤ 1 s po poprzednim (z tej samej wioski, jeśli strona ją pokazuje)
		const groups = [];
		list.forEach(c => {
			const g = groups.slice().reverse().find(x => x[0].key === c.key && c.t - x[x.length - 1].t <= KARETA_GAP_MS);
			if (g) { g.push(c); } else { groups.push([c]); }
		});
		return groups.sort((a, b) => a[a.length - 1].t - b[b.length - 1].t);
	}

	// klin ma wejść przed późniejszym z dwóch szlachciców: środek przerwy między nimi (bez przerwy – godzina późniejszego)
	const betweenNobles = (a, b) => (b.t - a.t >= 2 ? fmtTime(Math.floor((a.t + b.t) / 2), true) : b.text);
	// miejsca na klin w karecie: 1–2, 2–3, 3–4…
	const trainGaps = g => g.slice(1).map((b, i) => ({ label: `${i + 1}–${i + 2}`, text: betweenNobles(g[i], b) }));
	// najbliższa kareta widoczna na stronie, która jeszcze nie weszła; klin domyślnie przed ostatnim szlachcicem
	function findTrain() {
		const g = readPageIncomings().find(x => x.length > 1 && x[x.length - 1].t > nowMs());
		return g ? trainGaps(g).pop() : null;
	}
	const gapInfo = label => tx(`rozpoznana kareta: klin wejdzie między szlachcicem ${label}`, `noble train found: snipe lands between nobles ${label}`);

	const lastNobleTime = (pasted, target) => lastNobleFromLines(String(pasted || '').split('\n'), target);

	function fmtLeft(ms) {
		if (ms < 0) { return tx('minęło', 'too late'); }
		const s = Math.floor(ms / 1000);
		return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}.${Math.floor((ms % 1000) / 100)}`;
	}

	function loadSettings() {
		const s = Object.assign({}, DEFAULTS, storageGet('ustawienia') || {});
		s.nobles = Math.min(num(s.nobles, DEFAULTS.nobles), 10);
		// eskorta szlachcica: { jednostka: liczba }; starsze ustawienia miały tylko escAxe / escLight
		const saved = storageGet('ustawienia') || {};
		const clean = e => { const out = {}; ESCORT_UNITS.forEach(n => { const c = num(e[n], 0); if (c > 0) { out[n] = c; } }); return out; };
		s.escort = clean(s.escort && typeof s.escort === 'object' ? s.escort : { axe: num(s.escAxe, 20), light: num(s.escLight, 20) });
		// do 2.4.4 rozwinięcie „własne” zerowało eskortę – takie puste ustawienie wraca do domyślnego
		if (!saved.escortFirst && !Object.keys(s.escort).length) { s.escort = clean(DEFAULTS.escort); }
		s.escortFirst = clean(s.escortFirst && typeof s.escortFirst === 'object' ? s.escortFirst : DEFAULTS.escortFirst);
		delete s.escAxe; delete s.escLight;
		s.reserve = Math.min(num(s.reserve, 0), 10);
		s.minPop = num(s.minPop, 0);
		if (!['atak', 'klin'].includes(s.mode)) { s.mode = 'atak'; }
		const troops = list => (Array.isArray(list) ? list.filter(n => TROOPS.includes(n)) : null);
		s.offUnits = troops(s.offUnits) || DEFAULTS.offUnits.slice();
		s.byMode = Object.fromEntries(['atak', 'klin'].filter(m => s.byMode && s.byMode[m]).map(m => [m, { preset: s.byMode[m].preset, offUnits: troops(s.byMode[m].offUnits) || [] }]));
		s.own = { own1: troops(s.own && s.own.own1), own2: troops(s.own && s.own.own2) };
		if (!['off', 'deff', 'all', 'custom'].includes(s.preset) && !s.own[s.preset]) { s.preset = 'off'; }
		return s;
	}

	// Atak i Klin mają osobny wybór wojsk; za pierwszym razem Klin zaczyna od defensywnych, Atak od ofensywnych
	function switchMode(s, mode) {
		if (s.mode === mode) { return s; }
		const byMode = Object.assign({}, s.byMode, { [s.mode]: { preset: s.preset, offUnits: s.offUnits } });
		const t = byMode[mode] || { preset: mode === 'klin' ? 'deff' : 'off', offUnits: s.offUnits };
		return Object.assign({}, s, { mode, byMode, preset: t.preset, offUnits: t.offUnits });
	}

	// ---------- Cel ----------
	function readTarget() {
		// okno własnej wioski: celem jest ta wioska (klin na atak przychodzący)
		if (game_data.screen === 'overview' && game_data.village) {
			const m = String(game_data.village.coord || '').match(/(\d{1,3})\|(\d{1,3})/);
			if (!m) { return null; }
			return { id: Number(game_data.village.id), x: +m[1], y: +m[2], name: String(game_data.village.name || m[0]), own: true };
		}
		if (game_data.screen !== 'info_village') { return null; }
		const id = Number((location.search.match(/[?&]id=(\d+)/) || [])[1] || (typeof VillageInfo !== 'undefined' ? VillageInfo.village_id : 0));
		// współrzędne: pierwszy element z samym „553|491” – w wersji na komputer (tabela) i mobilnej (inne znaczniki)
		const box = $('#content_value').length ? $('#content_value') : $('#mobileContent');
		let x = 0, y = 0;
		box.find('td, span, div, b, strong').each(function () {
			if (x || this.children.length) { return; }
			const m = $(this).text().trim().match(/^\(?(\d{1,3})\|(\d{1,3})\)?$/);
			if (m) { x = Number(m[1]); y = Number(m[2]); }
		});
		if (!id || !x) { return null; }
		const name = $.trim(box.find('h2').first().text()) || $.trim(box.find('h3, h4').first().text());
		return { id, x, y, name: name || `${x}|${y}` };
	}

	// ---------- Dane z serwera gry ----------
	async function unitSpeeds() {
		const cached = storageGet('predkosci');
		if (cached && cached.snob) { return cached; }
		const xml = await $.get('/interface.php?func=get_unit_info');
		const speeds = {};
		$(xml).find('config').children().each(function () {
			const v = parseFloat($(this).find('speed').first().text());
			if (v > 0) { speeds[this.nodeName] = v; }
		});
		if (!speeds.snob) { throw tx('nie odczytałem prędkości jednostek.', 'could not read the unit speeds.'); }
		storageSet('predkosci', speeds);
		return speeds;
	}

	// Przegląd > Wojska „Wszystkie”, wszystkie strony; pierwszy wiersz każdej wioski = własne wojska w wiosce
	async function loadVillages(group) {
		const t = game_data.player.sitter && Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '';
		const html = await $.get(`/game.php?village=${game_data.village.id}${t}&screen=overview_villages&mode=units&type=complete&group=${encodeURIComponent(group)}&page=-1`);
		const doc = $('<div>').append($.parseHTML(html));
		const table = doc.find('#units_table');
		if (!table.length) { throw tx('nie odczytałem Przeglądu wojsk (wymaga Konta Premium).', 'could not read the troops overview (Premium Account required).'); }
		const cols = table.find('thead th img').map(function () {
			return (String($(this).attr('src') || '').match(/unit_(\w+)\./) || [])[1] || null;
		}).get();
		const villages = [];
		table.find('tbody').each(function () {
			const qe = $(this).find('.quickedit-vn').first();
			const m = qe.find('.quickedit-label').text().match(/\((\d{1,3})\|(\d{1,3})\)\s*K\d+\s*$/);
			if (!qe.length || !m) { return; }
			const units = {};
			$(this).find('tr').first().find('td.unit-item').each(function (i) { if (cols[i]) { units[cols[i]] = parseInt($(this).text(), 10) || 0; } });
			const label = qe.find('.quickedit-label');
			villages.push({ id: Number(qe.data('id')), name: String(label.attr('data-text') || '').trim(), x: +m[1], y: +m[2], units });
		});
		const groups = doc.find('.group-menu-item').map(function () {
			return { id: String($(this).data('group-id')), name: $(this).text().replace(/[[\]<>]/g, '').trim() };
		}).get();
		return { villages, groups };
	}

	// ---------- Obliczenia ----------
	// jednostki w offie: gotowy wybór albo własny (zaznaczenia schowane pod „inne jednostki”)
	const OFF_UNITS = ['axe', 'light', 'marcher', 'heavy', 'ram', 'catapult'];
	const DEFF_UNITS = ['spear', 'sword', 'archer', 'heavy'];
	// off, deff, all – stałe; own1, own2 – zapamiętane przez gracza; custom – jednorazowy wybór ikonami
	const offUnitsOf = s => ({ off: OFF_UNITS, deff: DEFF_UNITS, all: TROOPS, custom: s.offUnits }[s.preset] || s.own[s.preset] || []);
	const travelMs = (dist, speed) => Math.round(dist * speed * 60) * 1000;   // gra zaokrągla do pełnej sekundy

	// eskorta k szlachciców razem; withFirst: pierwszy ma własną (szlachcice wysyłani później, bez offa)
	function escortTotal(s, k, withFirst) {
		const sum = {};
		if (k < 1) { return sum; }
		const next = withFirst ? k - 1 : k;
		ESCORT_UNITS.forEach(n => { const c = (withFirst ? s.escortFirst[n] || 0 : 0) + next * (s.escort[n] || 0); if (c > 0) { sum[n] = c; } });
		return sum;
	}
	// wojska wioski po odjęciu tego, co ma zostać (keep); off z zaznaczonych jednostek
	function villageInfo(v, target, s, speeds, keep) {
		const u = v.units;
		const dist = Math.hypot(v.x - target.x, v.y - target.y);
		const left = Object.assign({}, u);
		Object.keys(keep).forEach(n => { left[n] = (u[n] || 0) - keep[n]; });
		const off = {};
		offUnitsOf(s).forEach(n => { if (left[n] > 0) { off[n] = left[n]; } });
		const pop = Object.keys(off).reduce((t, n) => t + off[n] * POP[n], 0);
		// klin wysyłany jest jako Wsparcie, a wsparcie z rycerzem idzie w całości jego tempem
		const offSpeed = s.mode === 'klin' && off.knight ? speeds.knight : Math.max(0, ...Object.keys(off).map(n => speeds[n] || 0));
		const offTravel = travelMs(dist, offSpeed);
		const escort = Object.assign({ snob: 1 }, s.escort);
		const nobleTravel = travelMs(dist, Math.max(...Object.keys(escort).map(n => speeds[n] || 0)));
		return { dist, off, pop, offTravel, escort, nobleTravel };
	}
	// ilu szlachciców wioska może wysłać z pełną eskortą
	const maxNobles = (v, s) => {
		let k = v.units.snob || 0;
		while (k > 0 && Object.keys(s.escort).some(n => (v.units[n] || 0) < k * s.escort[n])) { k--; }
		return k;
	};

	// tryb Atak: z każdej wioski off na tę samą godzinę
	// reserve: przy samym offie zostaw w wiosce eskortę na tylu szlachciców (godzina liczona tempem offa)
	function planAttacks(villages, target, s, speeds, landing, reserve = 0) {
		const keep = escortTotal(s, reserve, true);
		return villages.map(v => {
			const i = villageInfo(v, target, s, speeds, keep);
			return { v, dist: i.dist, off: i.pop > 0 ? { units: i.off, pop: i.pop, land: landing, send: landing - i.offTravel } : null };
		}).filter(r => r.off && r.off.pop >= s.minPop).sort((a, b) => a.off.send - b.off.send);
	}

	// tryb Atak z karetą: z każdej wioski, która ma n szlachciców z eskortą – jedna wysyłka (off + szlachcice razem).
	// Kareta idzie tempem najwolniejszej jednostki (szlachcic), odstępy ms między rozkazami ustala gra.
	function planKarety(villages, target, s, speeds, landing) {
		// 1. szlachcic jedzie w offie (bez osobnej eskorty), pozostali n − 1 osobno z eskortą
		const n = s.nobles;
		const escOk = (v, k) => !Object.keys(s.escort).some(u => (v.units[u] || 0) < k * s.escort[u]);
		return villages.filter(v => n > 0 && (v.units.snob || 0) >= n && escOk(v, n - 1)).map(v => {
			const i = villageInfo(v, target, s, speeds, escortTotal(s, n - 1, false));
			const travel = Math.max(i.offTravel, i.nobleTravel);   // kareta idzie tempem szlachcica
			const units = Object.assign({}, i.off, { snob: 1 });
			const cmd = { kind: 'Kareta', units, pop: i.pop, land: landing, send: landing - travel };
			return { v, dist: i.dist, pop: i.pop, off: i.off, cmd };
		}).filter(r => (r.pop > 0 || !offUnitsOf(s).length) && r.pop >= s.minPop).sort((a, b) => a.cmd.send - b.cmd.send);
	}

	// Plac z wpisanymi wojskami (ten sam mechanizm co „Wstaw na plac” w symulatorze) – atak klika gracz
	function placeLink(v, target, units) {
		const t = game_data.player.sitter && Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '';
		// target= sam nie wystarcza przy from=simulator (pole celu zostaje puste) – dokładamy współrzędne x, y
		return `/game.php?village=${v.id}${t}&screen=place&target=${target.id}&x=${target.x}&y=${target.y}&from=simulator` +
			Object.keys(units).map(n => `&att_${n}=${units[n]}`).join('');
	}

	function bbAttacks(rows, target, landing, title = tx('wejście', 'arrival')) {
		return `${tx('Cel', 'Target')}: [coord]${target.x}|${target.y}[/coord] – ${title}: ${fmtTime(landing, true)}\n[table][**]${tx('Wioska[||]Wysyłka[||]Populacja', 'Village[||]Send at[||]Population')}[/**]\n` +
			rows.map(r => `[*][coord]${r.v.x}|${r.v.y}[/coord][|]${fmtTime(r.off.send, true)}[|]${r.off.pop}`).join('\n') + '\n[/table]';
	}
	function bbKarety(rows, target, s, landing) {
		return `${tx('Cel', 'Target')}: [coord]${target.x}|${target.y}[/coord] – ${s.nobles === 1 ? tx('off z 1 szlachcicem: wejście', 'nuke with 1 noble: arrival') : tx(`kareta (off + ${s.nobles} szl.): wejście`, `noble train (nuke + ${s.nobles} nobles): arrival`)} ${fmtTime(landing, true)}\n` +
			`[table][**]${tx('Wioska[||]Wysyłka[||]Off (pop.)[||]Szlachcice', 'Village[||]Send at[||]Nuke (pop.)[||]Nobles')}[/**]\n` +
			rows.map(r => `[*][coord]${r.v.x}|${r.v.y}[/coord][|]${fmtTime(r.cmd.send, true)}[|]${r.pop}[|]${s.nobles}`).join('\n') + '\n[/table]';
	}
	// ---------- Panel ----------
	const escortText = s => Object.keys(s.escort).map(n => `${s.escort[n]} ${LABEL[n]}`).join(' + ');
	// składy eskort: first = pierwszy szlachcic (tylko przy samym offie), next = każdy następny
	const ESCORTS = { first: 'escortFirst', next: 'escort' };
	const escortKinds = s => ({ first: s.nobles === 0 && s.reserve > 0, next: s.nobles > 1 || (s.nobles === 0 && s.reserve > 1) });
	const ESCORT_LABEL = { first: tx('pierwszy szlachcic', 'first noble'), next: tx('każdy następny szlachcic', 'each further noble') };
	// Top i LK zawsze widoczne, pozostałe jednostki pod „własne”
	function escortInputs(s, kind) {
		const units = s[ESCORTS[kind]];
		const box = n => `<label><input type="text" class="${NS}_esc" data-kind="${kind}" data-unit="${n}" value="${units[n] || 0}" style="width:35px"> ${LABEL[n]}</label>`;
		const others = ESCORT_UNITS.filter(n => n !== 'axe' && n !== 'light' && game_data.units.includes(n));
		const open = others.some(n => units[n]);
		return `<span class="${NS}_escrow" data-kind="${kind}" style="${escortKinds(s)[kind] ? '' : 'display:none'}"><br>${ESCORT_LABEL[kind]}: ${box('axe')} ${box('light')}
			<a href="#" class="${NS}_escmore">[${tx('inne jednostki', 'other units')}${open ? ' ▲' : ' ▼'}]</a>
			<span class="${NS}_escother" style="${open ? '' : 'display:none'}"><br>${others.map(box).join(' ')}</span></span>`;
	}
	function pageIncomingsHtml() {
		const groups = readPageIncomings();
		if (!groups.length) { return tx('<small>na tej stronie nie widać ataków – wklej je wyżej albo wpisz godzinę</small>', '<small>no attacks visible on this page – paste them above or enter the time</small>'); }
		return groups.map(g => {
			const last = g[g.length - 1];
			const from = last.key ? ` ${tx('z', 'from')} ${last.key}` : '';
			const pick = (text, name, info) => `<a href="#" class="${NS}_ownpick" data-time="${esc(text)}" data-info="${esc(info)}">${name}</a>`;
			if (g.length > 1) {
				return `<b>${tx('Kareta', 'Noble train')} (${g.length})${from}</b> ${last.text.slice(0, 10)} ${g[0].text.slice(11)} – ${last.text.slice(11)}<br>${tx('wejście klina między szlachcicem', 'snipe between nobles')}: `
					+ trainGaps(g).map(x => pick(x.text, `[${x.label}]`, gapInfo(x.label))).join(' ');
			}
			return `${pick(last.text, `${esc(last.name || tx('Atak', 'Attack'))} – ${last.text.slice(11)}`, tx('z ataków na wioskę', 'from the attacks on the village'))} <small>${last.text.slice(0, 10)}</small>`;
		}).join('<br>') + `<br><small>${tx('Kliknij, żeby wpisać godzinę.', 'Click to fill in the time.')}</small>`;
	}
	// Klin: wpisz godzinę z karety widocznej na stronie
	function fillTrain(state, s) {
		const train = findTrain();
		if (!train) {
			state.info = readPageIncomings().length ? tx('nie widzę karety – wybierz atak z listy albo wpisz godzinę', 'no noble train found – pick an attack from the list or enter the time') : '';
			return s;
		}
		state.ldate = splitLanding(train.text)[0]; state.dateManual = true; state.info = gapInfo(train.label);
		return Object.assign({}, s, { landing: train.text });
	}
	function render(state) {
		const { s, target, groups } = state;
		$('#' + NS).remove();
		if (!$('#' + NS + '_css').length) {
			$('head').append(`<style id="${NS}_css">#${NS} label{display:inline;margin:0 6px 0 0;white-space:nowrap}#${NS} input{vertical-align:middle}
				#${NS} small{color:#5a4a2a}#${NS} td.num{text-align:right}#${NS} .pk-late{color:#999;text-decoration:line-through}
				#${NS} .pk-soon{color:#b00;font-weight:bold}#${NS} .pk-zero{color:#ccc}#${NS} .pk-rest{color:#999}#${NS} .pk-off{font-weight:bold}#${NS} .pk-units{display:flex;flex-wrap:wrap;gap:4px;margin:2px 0 4px 0}#${NS} .pk-unit{margin:0;padding:4px 7px;border:1px solid #c1a264;border-radius:3px;background:#fff5da;cursor:pointer;line-height:0}#${NS} .pk-unit img{opacity:.35}#${NS} .pk-unit input,#${NS} .pk-preset input{position:absolute;opacity:0;width:0;height:0;margin:0}#${NS} .pk-unit:has(:checked){background:#c4f0a8;border-color:#4a8a1e}#${NS} .pk-unit:has(:checked) img{opacity:1}#${NS} .pk-preset{margin:0 0 0 6px}#${NS} .pk-preset span{cursor:pointer;color:#603000;font-weight:bold;padding:1px 6px;border:1px solid #c1a264;border-radius:3px;background:#fff5da}#${NS} .pk-preset :checked+span{background:#c4f0a8;border-color:#4a8a1e}#${NS} .pk-tick{display:none;color:#060}#${NS} .pk-done .pk-tick{display:inline}#${NS} tr.pk-donerow td{opacity:.5}#${NS} .pk-list{overflow:auto;max-height:420px}#${NS} .pk-list th{position:sticky;top:0;z-index:1}#${NS} .pk-list td{white-space:nowrap;padding:1px 4px}#${NS} .pk-list tr:nth-child(odd) td{background:#fff5da}#${NS} .pk-list tr td.pk-off{background:#c4f0a8}#${NS} .pk-list tr:hover td{background:#f4d58a}
				@media (max-width: 700px) {
					#${NS}{padding:4px !important;font-size:13px}
					#${NS} h3 span{float:none !important;display:block}
					#${NS} table.pk-form td{display:block;width:auto !important;border:0}
					#${NS} table.pk-form tr > td:first-child{font-weight:bold;padding:6px 4px 0}
					#${NS} table.pk-form tr{display:block;border-bottom:1px solid #d6c08e}
					#${NS} .pk-hint{display:none !important}
					#${NS} input[type=text]{font-size:14px}
					#${NS}_ldate{width:7.5em !important}
					#${NS}_ltime{width:9em !important}
					#${NS} textarea{font-family:inherit;font-size:13px}
				}</style>`);
		}
		const unitBoxes = TROOPS.filter(n => game_data.units.includes(n)).map(n =>
			`<label class="pk-unit" title="${UNIT_NAME[n]}"><input type="checkbox" class="${NS}_unit" value="${n}" ${offUnitsOf(s).includes(n) ? 'checked' : ''}><img src="${image_base}unit/unit_${n}.webp" alt="${LABEL[n]}"></label>`).join('');
		const presets = [['off', tx('ofensywne', 'offensive')], ['deff', tx('defensywne', 'defensive')], ['all', tx('wszystkie', 'all')],
			['own1', tx('własne 1', 'custom 1')], ['own2', tx('własne 2', 'custom 2')]].map(([v, name]) =>
			`<label class="pk-preset"><input type="radio" name="${NS}_preset" value="${v}" ${s.preset === v ? 'checked' : ''}><span>${name}</span></label>`).join('');
		const groupOpts = (groups.length ? groups : [{ id: '0', name: tx('wszystkie', 'all') }]).map(g =>
			`<option value="${esc(g.id)}" ${String(g.id) === String(s.group) ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small> <span style="float:right;font-size:12px">${tx(`Zegar gry`, `Server time`)}: <b id="${NS}_clock"></b></span></h3>
				<table class="vis pk-form" style="width:100%">
					<tr><th colspan="2">${tx('Cel', 'Target')}: ${esc(target.name)} (${target.x}|${target.y})</th></tr>
					<tr><td style="width:170px">${tx(`Rodzaj`, `Type`)}</td><td>
						<label><input type="radio" name="${NS}_mode" value="atak" ${s.mode === 'atak' ? 'checked' : ''}> <b>${tx('Atak', 'Attack')}</b></label> <small class="pk-hint">${tx(`– off z każdej wioski o tej samej godzinie: sam off albo kareta (off + szlachcice z tej samej wioski)`, `– a nuke from every village arriving at the same time: nuke only or a noble train (nuke + nobles from the same village)`)}</small><br>
						<label><input type="radio" name="${NS}_mode" value="klin" ${s.mode === 'klin' ? 'checked' : ''}> <b>${tx('Klin', 'Snipe')}</b></label> <small class="pk-hint">${tx(`– wojsko z każdej wioski wchodzi pomiędzy grube: na godzinę ataku przychodzącego`, `– troops from every village land between the nobles: at the time of the incoming attack`)}</small></td></tr>
					<tr><td>${s.mode === 'klin' ? tx('Wejście klina', 'Snipe arrival') : tx('Wejście offa', 'Arrival')}</td><td>
						<input type="text" id="${NS}_ldate" value="${esc(state.ldate || todayStr())}" placeholder="${tx('dd.mm.rrrr', 'dd.mm.yyyy')}" style="width:80px" title="${tx('data (czas serwera)', 'date (server time)')}">
						<input type="text" id="${NS}_ltime" value="${esc(splitLanding(s.landing)[1])}" placeholder="${tx('gg:mm:ss:mmm', 'hh:mm:ss:mmm')}" style="width:95px" title="${tx('godzina gg:mm:ss:mmm (czas serwera)', 'time hh:mm:ss:mmm (server time)')}">
						<small class="pk-hint">${tx(`– data i godzina (czas serwera), ms opcjonalnie`, `– date and time (server time), ms optional`)}</small>
						<span class="pk-klinonly"><small id="${NS}_fetchinfo" style="margin-left:4px;font-weight:bold">${esc(state.info || '')}</small><br>
						<textarea id="${NS}_incomings" rows="3" style="width:98%;margin-top:4px" placeholder="${tx(`Nie musisz nic wklejać – możesz wpisać godzinę wyżej. Jeśli chcesz: zaznacz i skopiuj wiersze ataków z Przeglądy > Przybywające albo prośbę o wsparcie i wklej je tutaj. Wpisze się godzina między dwoma ostatnimi szlachcicami karety, a bez karety – ostatniego ataku.`, `Optional – you can just enter the time above. Or select and copy the attack rows from Overviews > Incoming or a support request and paste them here. The time between the last two nobles of the train is filled in, or of the last attack if there is no train.`)}"></textarea>
						<small style="color:#b00">${tx(`<b>Uwaga:</b> ataki wchodzące jeden po drugim w odstępie do 1 s skrypt traktuje jak karetę –
						kilka offów w małym odstępie też może tak wyglądać. Sprawdź godziny ataków.`,
						`<b>Note:</b> attacks arriving one after another within 1 s are treated as a noble train – several close nukes may look the same. Check the arrival times.`)}</small></span></td></tr>
					<tr class="pk-klinonly"><td style="vertical-align:top">${tx(`Ataki na wioskę`, `Attacks on the village`)}</td><td id="${NS}_own">${pageIncomingsHtml()}</td></tr>
					<tr class="pk-atakonly"><td>${tx('Szlachcice', 'Nobles')}</td><td><img src="${image_base}unit/unit_snob.webp" alt="" style="vertical-align:middle"> ${tx('ilu wysłać z każdej wioski', 'how many to send from each village')}: <input type="text" id="${NS}_nobles" value="${s.nobles}" style="width:25px">
						${[0, 1, 2, 3, 4, 5].map(k => `<a href="#" class="${NS}_nq" data-n="${k}" style="${k === s.nobles ? 'font-weight:bold' : ''}">[${k ? k : tx('sam off', 'nuke only')}]</a>`).join(' ')}
						<small class="pk-hint">${tx(`(0 = sam off; 1 = off ze szlachcicem; 2 i więcej = kareta)`, `(0 = nuke only; 1 = nuke with a noble; 2 or more = noble train)`)}</small>
						<span id="${NS}_reservebox" style="${s.nobles === 0 ? '' : 'display:none'}"><br>${tx('zostaw w wiosce wojska na eskortę dla', 'keep troops in the village as escort for')}
						<input type="text" id="${NS}_reserve" value="${s.reserve}" style="width:25px"> ${tx('szlachciców', 'nobles')}
						${[0, 1, 2, 3, 4, 5].map(k => `<a href="#" class="${NS}_rq" data-n="${k}" style="${k === s.reserve ? 'font-weight:bold' : ''}">[${k}]</a>`).join(' ')}
						<small>${tx('(0 = wyślij wszystko)', '(0 = send everything)')}</small></span>
						${escortInputs(s, 'first')}${escortInputs(s, 'next')}</td></tr>
					<tr><td style="vertical-align:top">${s.mode === 'klin' ? tx('Wojska w klinie', 'Troops in the snipe') : tx('Wojska w offie', 'Troops in the attack')}</td><td>
						<div class="pk-units">${unitBoxes}</div>
						<small>${tx('kliknij wojska, które mają iść, albo wybierz', 'click the troops to send, or choose')}:</small> ${presets}
						<br><small class="pk-hint">${tx('Własne 1 i 2 zapamiętują zaznaczone wojska. Atak i Klin mają osobny wybór.', 'Custom 1 and 2 remember the selected troops. Attack and Snipe have separate selections.')}</small>
						<input type="radio" name="${NS}_preset" value="custom" ${s.preset === 'custom' ? 'checked' : ''} style="display:none">
						<span id="${NS}_trainhint" style="${s.nobles > 1 ? '' : 'display:none'}"><br><small class="pk-atakonly pk-hint">${tx(`Przy karecie 1. szlachcic idzie w offie, a od offa odejmowana jest eskorta pozostałych szlachciców.`, `In a noble train the 1st noble goes with the nuke, and the escort of the other nobles is taken from the nuke.`)}</small></span></td></tr>
					<tr><td>${tx('Wioski', 'Villages')}</td><td>${tx('grupa', 'group')} <select id="${NS}_group">${groupOpts}</select>
						&nbsp; ${tx('off co najmniej', 'at least')} <input type="text" id="${NS}_minpop" value="${s.minPop}" style="width:50px"> ${tx('populacji', 'population')}</td></tr>
				</table>
				<div id="${NS}_out" style="margin-top:6px"></div>
			</div>`);
		$(`#${NS} .pk-klinonly`).toggle(s.mode === 'klin');
		$(`#${NS} .pk-atakonly`).toggle(s.mode === 'atak');
		// data + godzina → „dd.mm.rrrr gg:mm:ss:mmm”; bez ręcznej daty: dzisiaj, a gdy godzina już minęła – jutro
		const readLanding = () => {
			const time = String($(`#${NS}_ltime`).val()).trim();
			if (!time) { return ''; }
			let date = String($(`#${NS}_ldate`).val()).trim() || todayStr();
			if (!state.dateManual && date === todayStr()) {
				const t = parseLanding(`${date} ${time}`);
				if (t !== null && t < nowMs()) { date = todayStr(1); $(`#${NS}_ldate`).val(date); }
			}
			state.ldate = date;
			return `${date} ${time}`;
		};
		const checkedUnits = () => $(`.${NS}_unit`).filter(function () { return this.checked; }).map(function () { return this.value; }).get();
		const readEscort = kind => {
			const e = {};
			$(`.${NS}_esc[data-kind=${kind}]`).each(function () { const c = num(this.value, 0); if (c > 0) { e[this.dataset.unit] = c; } });
			return e;
		};
		const read = () => ({
			mode: $(`input[name=${NS}_mode]:checked`).val() || 'atak',
			landing: readLanding(),
			nobles: Math.min(num($(`#${NS}_nobles`).val(), DEFAULTS.nobles), 10),
			reserve: Math.min(num($(`#${NS}_reserve`).val(), 0), 10),
			escortFirst: readEscort('first'), escort: readEscort('next'),
			minPop: num($(`#${NS}_minpop`).val(), 0), group: String($(`#${NS}_group`).val()),
			preset: $(`input[name=${NS}_preset]:checked`).val() || 'off',
			offUnits: checkedUnits(), own: state.own || state.s.own, byMode: state.s.byMode
		});
		// zmiana ustawień: przelicz
		$('#' + NS).on('input change', 'table:first input', function () {
			const modeChanged = this.name === `${NS}_mode` || this.name === `${NS}_preset`;
			// własne 1 / 2: pierwszy wybór bierze zaznaczone teraz ikony, a każda zmiana ikon od razu się zapamiętuje
			const chosen = $(`input[name=${NS}_preset]:checked`).val(), isOwn = chosen in state.s.own;
			const remember = () => { state.own = Object.assign({}, state.own || state.s.own, { [chosen]: checkedUnits() }); };
			if (this.name === `${NS}_preset` && isOwn && !state.s.own[chosen]) { remember(); }
			if ($(this).hasClass(`${NS}_unit`)) {
				if (isOwn) { remember(); } else { $(`input[name=${NS}_preset][value=custom]`).prop('checked', true); }
			}
			let next = read();
			if (next.mode !== state.s.mode) {
				next = switchMode(Object.assign({}, next, { mode: state.s.mode }), next.mode);
				if (next.mode === 'klin') { next = fillTrain(state, next); }
			}
			if (!modeChanged && JSON.stringify(next) === JSON.stringify(state.s)) { return; }   // samo wyjście z pola: nie odświeżaj, bo przepadłoby kliknięcie w atak
			state.s = next; storageSet('ustawienia', state.s);
			$(`#${NS}_reservebox`).toggle(state.s.nobles === 0);
			$(`#${NS}_trainhint`).toggle(state.s.nobles > 1);
			const kinds = escortKinds(state.s);
			$(`#${NS} .${NS}_escrow`).each(function () { $(this).toggle(kinds[this.dataset.kind]); });
			[['nq', state.s.nobles], ['rq', state.s.reserve]].forEach(([cls, value]) =>
				$(`#${NS} .${NS}_${cls}`).each(function () { $(this).css('font-weight', Number($(this).data('n')) === value ? 'bold' : ''); }));
			if (modeChanged) { render(state); return; }
			draw(state);
		});
		$('#' + NS).on('click', `.${NS}_escmore`, function (e) {
			e.preventDefault();
			const box = $(this).siblings(`.${NS}_escother`).toggle();
			$(this).text(box.is(':visible') ? tx('[inne jednostki ▲]', '[other units ▲]') : tx('[inne jednostki ▼]', '[other units ▼]'));
		});
		// szybki wybór liczby szlachciców: 3 / 4 / 5 (albo wpisz dowolną w polu)
		$('#' + NS).on('click', `.${NS}_nq`, function (e) {
			e.preventDefault();
			$(`#${NS}_nobles`).val($(this).data('n')).trigger('input');
			$(`#${NS} .${NS}_nq`).css('font-weight', '').filter(this).css('font-weight', 'bold');
		});
		$('#' + NS).on('click', `.${NS}_rq`, function (e) {
			e.preventDefault();
			$(`#${NS}_reserve`).val($(this).data('n')).trigger('input');
		});
		// wklejenie ataków wpisuje godzinę (także gdy wcześniej wpisano ją ręcznie – wklejka to świadomy wybór)
		const fillFromIncomings = () => {
			const found = lastNobleTime($(`#${NS}_incomings`).val(), state.target);
			const t = found && found.text;
			const info = $(`#${NS}_fetchinfo`);
			if (!t) { info.text($(`#${NS}_incomings`).val().trim() ? tx('nie znalazłem ataków we wklejce – wpisz godzinę ręcznie', 'no attacks found in the pasted text – enter the time manually') : ''); return; }
			const [d, tm] = splitLanding(t);
			$(`#${NS}_ldate`).val(d); $(`#${NS}_ltime`).val(tm);
			state.ldate = d; state.dateManual = true;
			info.text(found.kareta ? tx('z karety: między dwoma ostatnimi szlachcicami', 'noble train: between the last two nobles') : tx('z ataków – brak karety, wzięty ostatni atak', 'no noble train – last attack used'));
			state.s = read(); storageSet('ustawienia', state.s);
			draw(state);
		};
		$('#' + NS).on('input', `#${NS}_ltime, #${NS}_ldate`, function () {
			$(`#${NS}_fetchinfo`).text(tx('ręcznie', 'manual'));
			if (this.id === `${NS}_ldate`) { state.dateManual = true; }
		});
		$('#' + NS).on('input', `#${NS}_incomings`, fillFromIncomings);
		$('#' + NS).on('click', `.${NS}_ownpick`, function (e) {
			e.preventDefault();
			const [d, tm] = splitLanding(String($(this).data('time')));
			$(`#${NS}_ldate`).val(d); $(`#${NS}_ltime`).val(tm);
			state.ldate = d; state.dateManual = true;
			state.info = String($(this).data('info'));
			$(`#${NS}_fetchinfo`).text(state.info);
			state.s = read(); storageSet('ustawienia', state.s);
			draw(state);
		});
		$('#' + NS).on('change', `#${NS}_group`, async () => {
			state.s = read(); storageSet('ustawienia', state.s);
			$(`#${NS}_out`).html(`<p>${tx('Wczytuję wojska z grupy…', 'Loading troops of the group…')}</p>`);
			try { Object.assign(state, await loadVillages(state.s.group)); draw(state); }
			catch (ex) { $(`#${NS}_out`).html(`<p style="color:#b00"><b>${esc(typeof ex === 'string' ? ex : tx('nie udało się wczytać wojsk.', 'could not load the troops.'))}</b></p>`); }
		});
		$('#' + NS).on('click', `#${NS}_bb`, function (e) {
			e.preventDefault();
			const box = $(`#${NS}_bbbox`).show().find('textarea');
			const text = state.bb ? state.bb() : '';
			box.val(text).trigger('focus').trigger('select');
			try { navigator.clipboard && navigator.clipboard.writeText(text).catch(() => {}); } catch (ex) { /* ręczne kopiowanie */ }
		});
		// lewy albo środkowy przycisk myszy
		$('#' + NS).on('click auxclick', `.${NS}_go`, function (e) {
			if (e.type === 'auxclick' && e.button !== 1) { return; }
			markOpened(state, Number($(this).data('id')));
		});
		draw(state);
		startClock();
	}

	const unitHeads = () => UNITS.filter(n => game_data.units.includes(n));
	const unitCells = (v, off) => unitHeads().map(n => {
		const c = v.units[n] || 0;
		return `<td class="num ${c ? (off && off[n] ? 'pk-off' : 'pk-rest') : 'pk-zero'}">${c}</td>`;
	}).join('');
	// otwarte ataki (dla celu, godziny i trybu) – pamiętane, bo klik otwiera Plac i strona z listą znika
	const openedKey = state => `${state.target.id}_${state.s.landing}_${state.s.mode}`;
	const openedList = state => (storageGet('otwarte') || {})[openedKey(state)] || [];
	function markOpened(state, id) {
		const all = storageGet('otwarte') || {}, key = openedKey(state), list = all[key] || [];
		delete all[key];
		const last = Object.entries(all).slice(-9);   // pamiętaj 10 ostatnich planów
		storageSet('otwarte', Object.fromEntries([...last, [key, list.includes(id) ? list : [...list, id]]]));
		$(`#${NS} .pk-cmd[data-id="${id}"]`).addClass('pk-done').closest('tr').addClass('pk-donerow');
		tick();
	}
	const villageCell = r => `<td class="pk-name" title="${fields(r.dist)}"><b>${esc(r.v.name)}</b> (${r.v.x}|${r.v.y}) K${Math.floor(r.v.y / 100)}${Math.floor(r.v.x / 100)}</td>`;
	const cmdCell = (c, v, target, label, done) => `<td class="pk-time">${fmtShort(c.send)}</td><td class="pk-time"><span class="pk-cd"></span></td>
		<td class="pk-cmd${done ? ' pk-done' : ''}" data-send="${c.send}" data-id="${v.id}"><a class="${NS}_go" data-id="${v.id}" href="${placeLink(v, target, c.units)}"><b>${label}</b></a> <span class="pk-tick" title="${tx('otwarte', 'opened')}">✓</span></td>`;

	// Gdy część wiosek nie zdąży: od której godziny wejścia zdążą wszystkie (w Klinie godzina jest z góry narzucona)
	function lateInfo(sends, shown, landing, klin) {
		if (shown === sends.length) { return ''; }
		const from = send => fmtShort(Math.ceil((nowMs() + landing - send) / 60000) * 60000).slice(0, 11);
		const none = shown ? '' : `<b>${tx('Na tę godzinę żadna wioska nie zdąży.', 'No village can arrive at this time.')}</b> `;
		if (klin) { return none && `<br>${none}`; }
		return `<br><small>${none}${shown ? tx('Pozostałe są za daleko na tę godzinę. ', 'The others are too far away for this time. ') : `${tx('Najbliższa zdąży przy wejściu od', 'The nearest one can arrive from')} <b>${from(Math.max(...sends))}</b>. `}${tx('Wszystkie zdążą przy wejściu od', 'All can arrive from')} <b>${from(Math.min(...sends))}</b>.</small>`;
	}

	function draw(state) {
		const { s, target, speeds } = state;
		const villages = state.villages.filter(v => v.x !== target.x || v.y !== target.y);   // z wioski celu nie da się wysłać do niej samej
		const out = $(`#${NS}_out`);
		const landing = parseLanding(s.landing);
		if (!s.landing) { out.html(`<p>${s.mode === 'klin' ? tx('Wpisz godzinę wejścia klina.', 'Enter the arrival time of the snipe.') : tx('Wpisz godzinę wejścia offa.', 'Enter the arrival time.')}</p>`); return; }
		if (landing === null) { out.html(`<p style="color:#b00"><b>${tx('Godzina wejścia: wpisz np. 27.11.2026 20:15:30:000', 'Arrival: enter e.g. 27.11.2026 20:15:30:000')}</b></p>`); return; }
		const cmdHeads = `<th>${tx('Czas wyjścia', 'Send at')}</th><th>${tx('Za', 'In')}</th><th>${tx('Rozkaz', 'Command')}</th>`;
		const heads = unitHeads().map(n => `<th><img src="${image_base}unit/unit_${n}.webp" title="${UNIT_NAME[n]}" alt="${LABEL[n]}"></th>`).join('');
		const bbLink = `<a href="#" id="${NS}_bb">[${tx('rozpiska BB', 'BB code list')}]</a>
			<div id="${NS}_bbbox" style="display:none;margin:4px 0"><textarea rows="5" style="width:98%" readonly></textarea><br>
				<small>${tx(`Skopiowane do schowka (jeśli przeglądarka pozwoliła).`, `Copied to the clipboard (if the browser allowed it).`)}</small></div>`;
		const foot = `<p style="margin:4px 0 0 0"><small>${tx('Rozkaz otwiera Plac tej wioski z wpisanymi wojskami i celem.', 'The command opens the rally point of that village with troops and target filled in.')} ${s.mode === 'klin'
			? tx('Klin wysyłasz sam jako <b>Wsparcie</b> (albo Napad, jeśli klin ma atakować), o godzinie z tabeli.', 'You send the snipe yourself as <b>Support</b> (or Attack, if it should attack), at the time shown in the table.')
			: tx('Atak wysyłasz sam, o godzinie z tabeli.', 'You send the attack yourself, at the time shown in the table.')}
			${s.mode === 'klin' && offUnitsOf(s).includes('knight') ? tx('Klin z rycerzem: czas liczony dla Wsparcia (całość idzie tempem rycerza).', 'Snipe with a paladin: time is calculated for Support (all troops move at the paladin’s speed).') : ''}
			${tx('✓ znaczy tylko, że rozkaz był już kliknięty.', '✓ only means that the command was already clicked.')}</small></p>`;
		const opened = openedList(state);
		const row = r => `<tr class="${opened.includes(r.v.id) ? 'pk-donerow' : ''}">`;

		if (s.mode === 'klin' || s.nobles === 0) {   // klin albo sam off: z każdej wioski jeden rozkaz
			const klin = s.mode === 'klin';
			const land = landing;
			const all = planAttacks(villages, target, s, speeds, land, klin ? 0 : s.reserve);
			const inTime = () => all.filter(r => r.off.send > nowMs());
			const rows = inTime();
			state.bb = () => bbAttacks(inTime(), target, land, klin ? tx('klin – wejście', 'snipe – arrival') : tx('wejście', 'arrival'));
			out.html(`<p style="margin:0 0 4px 0">${klin ? tx('Klinów', 'Snipes') : tx('Ataków', 'Attacks')}: <b class="pk-count">${rows.length}</b> ${tx(`z ${villages.length} wiosek, wejście`, `of ${villages.length} villages, arrival`)}: <b>${fmtTime(land, true)}</b>. ${bbLink}${lateInfo(all.map(r => r.off.send), rows.length, land, klin)}</p>
				<div class="pk-list"><table class="vis" style="width:100%"><tr><th>${tx('Wioska', 'Village')}</th>${heads}<th>Pop.</th>${cmdHeads}</tr>
				${rows.map(r => `${row(r)}${villageCell(r)}${unitCells(r.v, r.off.units)}<td class="num">${r.off.pop}</td>
					${cmdCell(r.off, r.v, target, klin ? tx('Klin', 'Snipe') : tx('Atak', 'Attack'), opened.includes(r.v.id))}</tr>`).join('')
					|| `<tr><td colspan="${unitHeads().length + 3}"><small>${all.length ? tx('żadna wioska nie zdąży na tę godzinę', 'no village can arrive at this time') : tx('żadna wioska nie spełnia warunków', 'no village meets the conditions')}</small></td></tr>`}
				</table></div>${foot}`);
			tick();
			return;
		}

		{   // off z jednym szlachcicem albo kareta
			const one = s.nobles === 1;
			const all = planKarety(villages, target, s, speeds, landing);
			const inTime = () => all.filter(r => r.cmd.send > nowMs());
			const rows = inTime();
			state.bb = () => bbKarety(inTime(), target, s, landing);
			out.html(`<p style="margin:0 0 4px 0">${one ? tx('Off z 1 szlachcicem, wejście', 'Nuke with 1 noble, arrival')
				: tx(`Kareta – off + <b>${s.nobles}</b> szl. z jednej wioski, wejście`, `Noble train – nuke + <b>${s.nobles}</b> nobles from one village, arrival`)} <b>${fmtTime(landing, true)}</b>.
				${one ? tx('Wiosek ze szlachcicem, które zdążą', 'Villages with a noble that can arrive in time')
				: tx(`Wiosek z ${s.nobles} szlachcicami i eskortą, które zdążą`, `Villages with ${s.nobles} nobles and escort that can arrive in time`)}: <b class="pk-count">${rows.length}</b>. ${bbLink}${lateInfo(all.map(r => r.cmd.send), rows.length, landing, false)}</p>
				<div class="pk-list"><table class="vis" style="width:100%"><tr><th>${tx('Wioska', 'Village')}</th>${heads}<th>${tx('Pop. offa', 'Nuke pop.')}</th>${cmdHeads}</tr>
				${rows.map(r => `${row(r)}${villageCell(r)}${unitCells(r.v, r.cmd.units)}<td class="num">${r.pop}</td>
					${cmdCell(r.cmd, r.v, target, one ? tx('Atak ze szl.', 'Attack + noble') : tx(`Kareta (${s.nobles})`, `Noble train (${s.nobles})`), opened.includes(r.v.id))}</tr>`).join('')
					|| `<tr><td colspan="${unitHeads().length + 3}"><small>${all.length ? tx('żadna wioska nie zdąży na tę godzinę', 'no village can arrive at this time') : one ? tx('żadna wioska nie ma szlachcica z wybranymi wojskami', 'no village has a noble with the selected troops')
					: tx(`żadna wioska nie ma ${s.nobles} szlachciców (1. w offie, pozostali z eskortą: ${escortText(s) || 'brak'})`, `no village has ${s.nobles} nobles (1st with the nuke, the others with escort: ${escortText(s) || 'none'})`)}</small></td></tr>`}
				</table></div>${foot}
				<p style="margin:2px 0 0 0"><small>${one ? '' : tx(`Link otwiera Plac z wpisanym offem i 1. szlachcicem; pozostałych szlachciców (z eskortą) dodajesz do karety na Placu.`, `The rally point opens with the nuke and the 1st noble; add the other nobles (with escort) to the train there.`)} ${tx('Godzina wysyłki liczona tempem szlachcica.', 'Sending time is based on the speed of the Nobleman.')}</small></p>`);
			tick();
			return;
		}

	}

	// odliczanie: jedna pętla na stronę, tylko wyświetla czas
	function tick() {
		const now = nowMs();
		$(`#${NS}_clock`).text(fmtTime(now));
		$(`#${NS} .pk-cmd`).each(function () {
			const left = Number($(this).data('send')) - now;
			if (left < -60000) {   // spóźnione znikają po minucie
				$(this).closest('tr').remove();
				$(`#${NS} .pk-count`).text($(`#${NS} .pk-cmd`).length);
				return;
			}
			$(this).closest('tr').find('.pk-cd').text(fmtLeft(left)).toggleClass('pk-soon', left > 0 && left < 10000).toggleClass('pk-late', left < 0);
		});
	}
	function startClock() {
		if (window[NS + '_timer']) { clearInterval(window[NS + '_timer']); }
		window[NS + '_timer'] = setInterval(() => { if (!$('#' + NS).length) { clearInterval(window[NS + '_timer']); return; } tick(); }, 100);
	}

	// ---------- Start ----------
	async function main() {
		if (typeof game_data === 'undefined') { notify(`${NAME}: ${tx(`uruchom skrypt w grze.`, `run the script in the game.`)}`); return; }
		if (!game_data.features || !game_data.features.Premium || !game_data.features.Premium.active) {
			notify(`${NAME}: ${tx(`skrypt korzysta z Przeglądu wojsk, który wymaga Konta Premium.`, `the script uses the troops overview, which requires a Premium Account.`)}`, 'ErrorMessage'); return;
		}
		$('#' + NS).remove();   // drugi start: stary panel nie może mieszać się z odczytem strony
		const target = readTarget();
		if (!target) { notify(`${NAME}: ${tx(`otwórz stronę informacji o wiosce celu albo okno swojej wioski i uruchom skrypt ponownie.`, `open the info page of the target village or the overview of your own village and run the script again.`)}`, 'ErrorMessage'); return; }
		const saved = loadSettings();
		const [speeds, data] = await Promise.all([unitSpeeds(), loadVillages(saved.group)]);
		// kareta na własną wioskę: od razu Klin z gotową godziną (na cudzej wiosce mogą to być własne ataki, więc trybu nie zmieniamy)
		const owner = ($('#content_value a[href*="screen=info_player"]').first().attr('href') || '').match(/[?&]id=(\d+)/);
		const own = target.own || (owner && owner[1] === String(game_data.player.id));
		const state = { target, speeds, villages: data.villages, groups: data.groups };
		const s = target.own || (own && findTrain()) ? switchMode(saved, 'klin') : saved;
		render(Object.assign(state, { s: s.mode === 'klin' ? fillTrain(state, s) : s }));
	}

	if (Date.now() - (window[NS + '_lastRun'] || 0) < 500) { return; } // gra potrafi wykonać skrót dwa razy naraz
	window[NS + '_lastRun'] = Date.now();
	main().catch(ex => {
		notify(NAME + ': ' + (typeof ex === 'string' ? ex : tx('błąd', 'error') + ' – ' + (ex && ex.message ? ex.message : ex)), 'ErrorMessage');
		console.error(NAME, ex);
	});
})();

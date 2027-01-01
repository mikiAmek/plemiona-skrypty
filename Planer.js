/*
 * Planer v2.10.5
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
 * W Klinie godzina wpisuje się sama z karety widocznej na stronie albo po wklejeniu ataków: godzina ostatniego
 * szlachcica z karety (ataki co ≤ 1 s), a bez karety – ostatniego ataku. Milisekundy klina gracz ustawia sam przy wysyłaniu.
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
	const VERSION = 'v2.10.5';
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
	const num = (v, d) => { const n = parseInt(String(v).replace(/(\d)[\s.](?=\d{3})/g, '$1'), 10);   // „10 000” i „10.000” → 10000
		 return Number.isFinite(n) && n >= 0 ? n : d; };

	// Zegar gry: Timing.getCurrentServerTime() to dokładny czas serwera (ms od 1970, UTC).
	// Godziny pokazujemy w czasie serwera: UTC + server_utc_diff. Zmiana czasu (marzec, październik): gdy zegar przeglądarki
	// idzie tak samo jak zegar serwera, przesunięcie bierzemy dla danej chwili, a nie z chwili otwarcia strony.
	const nowMs = () => (typeof Timing !== 'undefined' && Timing.getCurrentServerTime ? Timing.getCurrentServerTime() : Date.now());
	const PAGE_DIFF = (typeof server_utc_diff !== 'undefined' ? Number(server_utc_diff) : 3600) * 1000;
	const localDiff = ms => -new Date(ms).getTimezoneOffset() * 60000;
	const SAME_ZONE = localDiff(nowMs()) === PAGE_DIFF;
	// Polskie światy: przesunięcie liczymy dla strefy serwera (Warszawa) na daną chwilę, niezależnie od strefy urządzenia.
	// Używamy tego tylko, gdy zgadza się z tym, co podaje gra (albo gra nie podaje nic).
	const warsawDiff = (() => {
		if (!PL) { return null; }
		try {
			const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
			const cache = {};
			const diff = ms => {
				const key = Math.floor(ms / 900000);   // zmiana czasu wypada o pełnej godzinie
				if (cache[key] === undefined) {
					const p = {};
					f.formatToParts(key * 900000).forEach(x => { p[x.type] = Number(x.value); });
					cache[key] = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - key * 900000;
				}
				return cache[key];
			};
			return typeof server_utc_diff === 'undefined' || diff(nowMs()) === PAGE_DIFF ? diff : null;
		} catch (e) { return null; }
	})();
	const utcDiff = ms => (warsawDiff ? warsawDiff(ms) : SAME_ZONE ? localDiff(ms) : PAGE_DIFF);
	function fmtTime(ms, withDate) {
		const d = new Date(ms + utcDiff(ms));
		const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}:${pad(d.getUTCMilliseconds(), 3)}`;
		return withDate ? `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${t}` : t;
	}
	// „27.11 20:15:30:250” – do tabeli (rozkazy na dalekie cele wychodzą nawet dzień wcześniej)
	const noMs = text => String(text).replace(/:\d{3}$/, '');   // godzina ataku bez milisekund – klin co do ms gracz ustawia sam przy wysyłaniu
	const noZeroMs = text => String(text).replace(/:000$/, '');   // „20:00:00:000” → „20:00:00”; inne milisekundy zostają
	const fmtFull = ms => noZeroMs(fmtTime(ms, true));
	const fmtShort = ms => fmtFull(ms).replace(/\.\d{4} /, ' ');
	// „27.11.2026 20:15:30:250” (czas serwera) → ms; sekundy i milisekundy opcjonalne; nieistniejąca data albo godzina → null
	function parseLanding(text) {
		const m = String(text).trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2})(?:[:.,](\d{1,3}))?)?$/);
		if (!m) { return null; }
		const [day, month, year, hour, minute, sec] = m.slice(1, 7).map(x => Number(x || 0));
		if (hour > 23 || minute > 59 || sec > 59 || new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day || month < 1 || month > 12) { return null; }
		const clock = Date.UTC(year, month - 1, day, hour, minute, sec, m[7] ? Number(m[7].padEnd(3, '0')) : 0);
		const t = clock - utcDiff(clock - utcDiff(clock));
		return t + utcDiff(t) === clock ? t : null;   // godzina, której nie ma (noc zmiany czasu na letni)
	}
	// Ataki odczytane ze strony mają dokładny czas z gry; tekst „31.10 02:30” w noc zmiany czasu pasuje do dwóch chwil
	const exactLanding = {};
	const landingMs = text => (Object.prototype.hasOwnProperty.call(exactLanding, String(text).trim()) ? exactLanding[String(text).trim()] : parseLanding(text));
	// „27.11.2026 20:15:30:250” ↔ ['27.11.2026', '20:15:30:250']
	const splitLanding = text => { const m = String(text || '').trim().match(/^(\S+)\s+(\S+)$/); return m ? [m[1], m[2]] : ['', String(text || '').trim()]; };
	const todayStr = (plusDays = 0) => {   // dni liczone po kalendarzu, bo doba zmiany czasu ma 23 albo 25 godzin
		const now = nowMs(), d = new Date(now + utcDiff(now) + plusDays * 86400000);
		return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
	};

	// Wpisywanie skrótem: „2015” albo „20.15” → 20:15:00, „201530” → 20:15:30, „3012” albo „30.12” → 30.12 najbliższego roku.
	// done = gracz wyszedł z okienka; w trakcie pisania zmieniamy tylko to, co jest już jednoznaczne
	function fullTime(raw, done) {
		let text = String(raw).trim();
		if (/^\d{1,6}$/.test(text) && text.length !== 5 && (done || text.length === 4 || text.length === 6)) {
			if (text.length % 2) { text = '0' + text; }
			text = text.padEnd(6, '0').match(/../g).join(':');
		}
		const m = text.match(/^(\d{1,2})[:., ](\d{2})(?:[:., ](\d{2})(?:[:., ](\d{1,3}))?)?$/);
		return m ? `${pad(m[1])}:${m[2]}:${m[3] || '00'}${m[4] ? ':' + m[4].padEnd(3, '0') : ''}` : text;
	}
	function fullDate(raw, done = true) {
		const text = String(raw).trim().replace(/^(\d{1,2}) (\d{1,2}) (\d{4}|\d{2})$/, '$1.$2.$3').replace(/^(\d{2})(\d{2})(\d{2}|\d{4})?$/, (all, d, m, y) => `${d}.${m}.${y || ''}`);
		const m = text.match(/^(\d{1,2})[.,/ -](\d{1,2})(?:[.,/-](\d{4}|\d{2})?)?$/);
		// w trakcie pisania „30.1” może być początkiem „30.12”, a „30.12.20” – początkiem „30.12.2026”
		if (!m || (!done && (m[2].length < 2 || (m[3] || '').length === 2))) { return text; }
		const year = Number(todayStr().slice(6)), date = y => `${pad(m[1])}.${pad(m[2])}.${y}`;
		if (m[3]) { return date(m[3].length === 2 ? '20' + m[3] : m[3]); }
		return date(parseLanding(`${date(year)} 23:59:59`) < nowMs() ? year + 1 : year);
	}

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
		return text && all ? { coords: all[all.length - 1].slice(1, -1), target: all.length > 1 ? all[all.length - 2].slice(1, -1) : '', text } : null;
	}
	// kareta: ataki co ≤ 1 s po poprzednim, z tej samej wioski (jeśli ją widać); grupy od najwcześniejszej
	function groupAttacks(list) {
		const groups = [];
		list.sort((a, b) => a.t - b.t).forEach(c => {
			const g = groups.slice().reverse().find(x => x[0].key === c.key && c.t - x[x.length - 1].t <= KARETA_GAP_MS);
			if (g) { g.push(c); } else { groups.push([c]); }
		});
		return groups.sort((a, b) => a[a.length - 1].t - b[b.length - 1].t);
	}
	const lastOf = g => g[g.length - 1];
	// wklejone ataki → { text: godzina, kareta }: ostatni szlachcic najbliższej karety, a bez karety ostatni atak; albo null.
	// Cel z wiersza albo z nagłówka prośby („Wioska: …”): ataki na inne wioski pomijamy.
	function lastNobleTime(pasted, target) {
		const list = [];
		let header = '';
		String(pasted || '').split('\n').forEach(line => {
			const c = parseIncoming(line);
			if (!c) {
				const h = /(?:Village|Wioska|Target|Cel)\b/i.test(line) && line.match(/(?:\(|\[coord\])(\d{1,3}\|\d{1,3})(?:\)|\[\/coord\])/);
				if (h) { header = h[1]; }
				return;
			}
			const t = parseLanding(c.text), aim = c.target || header;
			if (t !== null && (!aim || aim === `${target.x}|${target.y}`) && !list.some(x => x.t === t && x.key === c.coords)) { list.push({ t, text: c.text, key: c.coords }); }
		});
		const groups = groupAttacks(list), trains = groups.filter(g => g.length > 1);
		const coming = groups.filter(g => lastOf(g).t > nowMs());
		const train = coming.find(g => g.length > 1) || (coming.length ? null : lastOf(trains));
		if (train) { return { text: noMs(lastOf(train).text), kareta: true }; }
		return groups.length ? { text: noMs(lastOf(lastOf(coming.length ? coming : groups)).text), kareta: false } : null;
	}
	// ataki widoczne na bieżącej stronie – czytane dopiero po uruchomieniu skryptu, wybór godziny kliknięciem
	//  - okno własnej wioski: widżet „Wojska przybywające” („dzisiaj o 09:40:55:249”, „jutro o …”, „dnia 28.11. o …”),
	//  - strona wioski: wiersze „… (416|471) K44 … Czas przybycia: 19.11.26 10:22:55:237 …”.
	function readPageIncomings() {
		const list = [];
		$('#commands_incomings tr.command-row').each(function () {
			if (!$(this).find('img[src*="/command/attack"]').length) { return; }   // tylko ataki, bez wsparć
			const txt = $(this).find('td').eq(1).text().replace(/\s+/g, ' ').trim();
			// odliczanie gry zna dokładny czas wejścia; „jutro” na stronie otwartej przed północą byłoby już innym dniem
			const end = Number($(this).find('[data-endtime]').attr('data-endtime')), ms = (txt.match(/:\d{2}:\d{2}:?(\d{3})/) || [])[1];
			const text = end > 0 ? fmtTime(end * 1000 + Number(ms || 0), true) : relativeTime(txt);
			if (!text) { return; }
			const t = end > 0 ? end * 1000 + Number(ms || 0) : parseLanding(text);
			if (end > 0 && !(exactLanding[noMs(text)] <= t)) { exactLanding[noMs(text)] = Math.floor(t / 1000) * 1000; }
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
		return groupAttacks(list);
	}

	// najbliższa kareta widoczna na stronie, która jeszcze nie weszła → jej ostatni szlachcic
	function findTrain() {
		const g = readPageIncomings().find(x => x.length > 1 && x[x.length - 1].t > nowMs());
		return g ? g[g.length - 1] : null;
	}
	const TRAIN_INFO = tx('kareta – ostatni szlachcic', 'noble train – last noble');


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
		s.escort = clean(saved.escort && typeof saved.escort === 'object' ? saved.escort : { axe: num(saved.escAxe, 20), light: num(saved.escLight, 20) });
		// do 2.4.4 rozwinięcie „własne” zerowało eskortę – takie puste ustawienie wraca do domyślnego
		if (!saved.escortFirst && !Object.keys(s.escort).length) { s.escort = clean(DEFAULTS.escort); }
		s.escortFirst = clean(s.escortFirst && typeof s.escortFirst === 'object' ? s.escortFirst : DEFAULTS.escortFirst);
		delete s.escAxe; delete s.escLight;
		s.reserve = Math.min(num(s.reserve, 0), 10);
		s.minPop = num(s.minPop, 0);
		if (!['atak', 'klin'].includes(s.mode)) { s.mode = 'atak'; }
		const troops = list => (Array.isArray(list) ? list.filter(n => TROOPS.includes(n)) : null);
		s.offUnits = troops(s.offUnits) || DEFAULTS.offUnits.slice();
		s.byMode = Object.fromEntries(['atak', 'klin'].filter(m => s.byMode && s.byMode[m]).map(m => [m, { preset: s.byMode[m].preset, offUnits: troops(s.byMode[m].offUnits) || [], landing: String(s.byMode[m].landing || ''), dayPicked: !!s.byMode[m].dayPicked, fromTrain: !!s.byMode[m].fromTrain }]));
		s.own = { own1: troops(s.own && s.own.own1), own2: troops(s.own && s.own.own2) };
		if (!['off', 'deff', 'all', 'custom'].includes(s.preset) && !(['own1', 'own2'].includes(s.preset) && s.own[s.preset])) { s.preset = 'off'; }
		return s;
	}

	// Atak i Klin mają osobne wojska i godzinę; godzina klina dotyczy tylko wioski, dla której ją wybrano (klinFor).
	// Klin zawsze zaczyna od defensywnych, Atak od ofensywnych; „wszystkie” i własny wybór zostają zapamiętane.
	const startPreset = (mode, preset) => (mode === 'klin' && preset === 'off' ? 'deff' : mode === 'atak' && preset === 'deff' ? 'off' : preset);
	function switchMode(s, mode, targetId) {
		if (s.mode === mode) { return s; }
		const byMode = Object.assign({}, s.byMode, { [s.mode]: { preset: s.preset, offUnits: s.offUnits, landing: s.landing, dayPicked: s.dayPicked, fromTrain: s.fromTrain } });
		const t = byMode[mode] || { preset: mode === 'klin' ? 'deff' : 'off', offUnits: s.offUnits, landing: '' };
		return freshLanding(Object.assign({}, s, { mode, byMode, preset: startPreset(mode, t.preset), offUnits: t.offUnits, landing: t.landing || '', dayPicked: !!t.dayPicked, fromTrain: !!t.fromTrain }), targetId);
	}
	// zapamiętana godzina: w Klinie tylko dla tej samej wioski i gdy jeszcze nie minęła; w Ataku miniona → ta sama godzina dziś albo jutro
	function freshLanding(s, targetId) {
		const [, time] = splitLanding(s.landing), past = !(landingMs(s.landing) > nowMs());
		if (s.mode === 'klin') {
			const other = s.klinFor !== targetId, preset = other ? startPreset('klin', s.preset) : s.preset;
			return past || other ? Object.assign({}, s, { preset, landing: '', dayPicked: false, fromTrain: false }) : s;
		}
		return time && past ? Object.assign({}, s, { landing: `${autoDate(time)} ${time}`, dayPicked: false }) : s;
	}
	// data, gdy gracz jej nie wpisał: dzisiaj, a jeśli godzina już minęła – jutro
	function autoDate(time) {
		const t = parseLanding(`${todayStr()} ${time}`);
		return t !== null && t < nowMs() ? todayStr(1) : todayStr();
	}
	// pole z datą ma zawsze pokazywać to, co liczy lista
	function syncDate(state, s) {
		const [date, time] = splitLanding(s.landing);
		state.ldate = date; state.fromTrain = !!s.fromTrain;
		state.dateManual = !!date && (!!s.dayPicked || date !== autoDate(time));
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
		if (cached && game_data.units.every(n => n === 'militia' || cached[n] > 0)) { return cached; }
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
		if (!table.length) { throw tx('nie odczytałem Przeglądu wojsk.', 'could not read the troops overview.'); }
		const cols = table.find('thead th img').map(function () {
			return (String($(this).attr('src') || '').match(/unit_([a-z]+)/) || [])[1] || null;   // także „unit_ram@2x.webp” w aplikacji na telefonie
		}).get();
		const villages = [];
		let unread = 0;   // wioski z Przeglądu, których nie udało się odczytać
		table.find('tbody').each(function () {
			const qe = $(this).find('.quickedit-vn').first();
			const m = qe.find('.quickedit-label').text().match(/\((\d{1,3})\|(\d{1,3})\)\s*([A-Z]\d+)\s*$/);
			if (qe.length && !m) { unread++; }
			if (!qe.length || !m) { return; }
			const units = {};
			$(this).find('tr').first().find('td.unit-item').each(function (i) { if (cols[i]) { units[cols[i]] = num($.trim($(this).text()), 0); } });
			const label = qe.find('.quickedit-label');
			villages.push({ id: Number(qe.data('id')), name: String(label.attr('data-text') || '').trim(), x: +m[1], y: +m[2], continent: m[3], units });
		});
		const groups = doc.find('.group-menu-item').map(function () {
			return { id: String($(this).data('group-id')), name: $(this).text().replace(/[[\]<>]/g, '').trim() };
		}).get();
		return { villages, groups, unread };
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
	// tryb Atak: z każdej wioski off na tę samą godzinę
	// reserve: przy samym offie zostaw w wiosce eskortę na tylu szlachciców (godzina liczona tempem offa)
	function planAttacks(villages, target, s, speeds, landing, reserve = 0) {
		const keep = escortTotal(s, reserve, true);
		return villages.map(v => {
			const i = villageInfo(v, target, s, speeds, keep);
			return { v, dist: i.dist, off: i.pop > 0 ? { units: i.off, pop: i.pop, land: landing, send: landing - i.offTravel } : null };
		}).filter(r => r.off && (s.mode === 'klin' || r.off.pop >= s.minPop)).sort((a, b) => a.off.send - b.off.send);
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
		return `${tx('Cel', 'Target')}: [coord]${target.x}|${target.y}[/coord] – ${title}: ${fmtFull(landing)}\n[table][**]${tx('Wioska[||]Wysyłka[||]Populacja', 'Village[||]Send at[||]Population')}[/**]\n` +
			rows.map(r => `[*][coord]${r.v.x}|${r.v.y}[/coord][|]${fmtFull(r.off.send)}[|]${r.off.pop}`).join('\n') + '\n[/table]';
	}
	function bbKarety(rows, target, s, landing) {
		return `${tx('Cel', 'Target')}: [coord]${target.x}|${target.y}[/coord] – ${s.nobles === 1 ? tx('off z 1 szlachcicem: wejście', 'nuke with 1 noble: arrival') : tx(`kareta (off + ${s.nobles} szl.): wejście`, `noble train (nuke + ${s.nobles} nobles): arrival`)} ${fmtFull(landing)}\n` +
			`[table][**]${tx('Wioska[||]Wysyłka[||]Off (pop.)[||]Szlachcice', 'Village[||]Send at[||]Nuke (pop.)[||]Nobles')}[/**]\n` +
			rows.map(r => `[*][coord]${r.v.x}|${r.v.y}[/coord][|]${fmtFull(r.cmd.send)}[|]${r.pop}[|]${s.nobles}`).join('\n') + '\n[/table]';
	}
	// ---------- Panel ----------
	const escortText = s => Object.keys(s.escort).map(n => `${s.escort[n]} ${LABEL[n]}`).join(' + ');
	// składy eskort: first = pierwszy szlachcic (tylko przy samym offie), next = każdy następny
	const ESCORTS = { first: 'escortFirst', next: 'escort' };
	// zostawianie eskorty ma sens tylko, gdy wysyłamy wojska, z których się składa (np. nie przy samym zwiadzie)
	const reserveShown = s => s.nobles === 0 && offUnitsOf(s).some(n => n === 'axe' || n === 'light' || s.escortFirst[n] || s.escort[n]);
	const escortKinds = s => ({ first: reserveShown(s) && s.reserve > 0, next: s.nobles > 1 || (reserveShown(s) && s.reserve > 1) });
	const ESCORT_LABEL = { first: tx('1. szlachcic', '1st noble'), next: tx('każdy następny', 'each further noble') };
	// Top i LK zawsze widoczne, pozostałe jednostki pod „własne”
	function escortInputs(s, kind) {
		const units = s[ESCORTS[kind]];
		const box = n => `<label><input type="text" class="${NS}_esc" data-kind="${kind}" data-unit="${n}" value="${units[n] || 0}" style="width:35px"> ${LABEL[n]}</label>`;
		const others = ESCORT_UNITS.filter(n => n !== 'axe' && n !== 'light' && game_data.units.includes(n));
		const open = others.some(n => units[n]);
		return `<span class="${NS}_escrow" data-kind="${kind}" style="${escortKinds(s)[kind] ? '' : 'display:none'}"><br>${ESCORT_LABEL[kind]}: ${box('axe')} ${box('light')}
			<a href="#" class="${NS}_escmore">[${tx('więcej', 'more')}${open ? ' ▲' : ' ▼'}]</a>
			<span class="${NS}_escother" style="${open ? '' : 'display:none'}"><br>${others.map(box).join(' ')}</span></span>`;
	}
	function pageIncomingsHtml() {
		const groups = readPageIncomings();
		return groups.map(g => {
			const last = g[g.length - 1];
			const from = last.key ? ` ${tx('z', 'from')} ${last.key}` : '';
			const pick = (text, name, info) => `<a href="#" class="${NS}_ownpick" data-time="${esc(noMs(text))}" data-ms="${Math.floor(last.t / 1000) * 1000}" data-info="${esc(info)}">${name}</a>`;
			if (g.length > 1) {
				return `${pick(last.text, `${tx('Kareta', 'Noble train')} (${g.length})${from} – ${tx('ostatni szlachcic', 'last noble')} ${noMs(last.text.slice(11))}`, TRAIN_INFO)} <small>${last.text.slice(0, 10)}</small>`;
			}
			return `${pick(last.text, `${esc(last.name || tx('Atak', 'Attack'))} – ${noMs(last.text.slice(11))}`, '')} <small>${last.text.slice(0, 10)}</small>`;
		}).join('<br>');
	}
	// skąd godzina; przy karecie ostrzeżenie, bo offy co ≤ 1 s wyglądają tak samo
	const infoHtml = info => (info === TRAIN_INFO
		? `<b>${esc(info)}</b> <span style="color:#b00">${tx('(sprawdź, czy to nie kilka offów)', '(check that these are not just nukes)')}</span>` : esc(info || ''));
	// Klin: wpisz godzinę z karety widocznej na stronie
	function fillTrain(state, s) {
		const train = findTrain();
		if (s.landing && !(s.fromTrain && train)) {   // godzina wybrana przez gracza dla tej wioski zostaje
			const same = readPageIncomings().some(g => g.length > 1 && noMs(lastOf(g).text) === noMs(s.landing));
			state.info = same ? TRAIN_INFO : '';
			return s;
		}
		if (!train) {
			state.info = readPageIncomings().length ? tx('nie widzę karety – wybierz atak', 'no noble train – pick an attack') : '';
			return s;
		}
		state.ldate = splitLanding(noMs(train.text))[0]; state.dateManual = true; state.info = TRAIN_INFO;
		state.fromTrain = true;
		exactLanding[noMs(train.text)] = Math.floor(train.t / 1000) * 1000;
		return Object.assign({}, s, { landing: noMs(train.text), fromTrain: true });
	}
	function render(state) {
		const { s, target, groups } = state;
		$('#' + NS).remove();
		if (!$('#' + NS + '_css').length) {
			$('head').append(`<style id="${NS}_css">#${NS} label{display:inline;margin:0 6px 0 0;white-space:nowrap}#${NS} input{vertical-align:middle}
				#${NS} small{color:#5a4a2a}#${NS} td.num{text-align:right}#${NS} .pk-late{color:#999;text-decoration:line-through}
				#${NS} .pk-soon{color:#b00;font-weight:bold}#${NS} .pk-zero{color:#ccc}#${NS} .pk-rest{color:#999}#${NS} .pk-off{font-weight:bold}#${NS} .pk-units{display:flex;flex-wrap:wrap;gap:4px;margin:2px 0 4px 0}#${NS} .pk-unit{margin:0;padding:4px 7px;border:1px solid #c1a264;border-radius:3px;background:#fff5da;cursor:pointer;line-height:0}#${NS} .pk-unit img{opacity:.35}#${NS} .pk-unit input,#${NS} .pk-preset input{position:absolute;opacity:0;width:0;height:0;margin:0}#${NS} .pk-unit:has(:checked){background:#c4f0a8;border-color:#4a8a1e}#${NS} .pk-unit:has(:checked) img{opacity:1}#${NS} .pk-preset{margin:0 0 0 6px}#${NS} .pk-preset span,#${NS} .pk-btn{cursor:pointer;color:#603000;font-weight:bold;padding:1px 6px;border:1px solid #c1a264;border-radius:3px;background:#fff5da}#${NS} .pk-btn{display:inline-block;margin:1px 3px 1px 2px}#${NS} .pk-preset :checked+span,#${NS} .pk-on{border-color:#2b1600;box-shadow:0 0 0 1px #2b1600}#${NS} .pk-tick{display:none;color:#060}#${NS} .pk-done .pk-tick{display:inline}#${NS} tr.pk-donerow td{opacity:.5}#${NS} .pk-list{overflow:auto;max-height:420px}#${NS} .pk-wait{opacity:.35;pointer-events:none}#${NS}_clock,#${NS} .pk-time{font-variant-numeric:tabular-nums}
				@media (pointer: coarse) { #${NS} .pk-list{width:0;min-width:100%} }#${NS} .pk-list th{position:sticky;top:0;z-index:1}#${NS} .pk-list td{white-space:nowrap;padding:1px 4px}#${NS} .pk-list tr:nth-child(odd) td{background:#fff5da}#${NS} .pk-list tr td.pk-off{background:#c4f0a8}#${NS} .pk-list tr:hover td{background:#f4d58a}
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
			`<label class="pk-preset" title="${v.startsWith('own') ? tx('zapamiętuje zaznaczone wojska', 'remembers the selected troops') : ''}"><input type="radio" name="${NS}_preset" value="${v}" ${s.preset === v ? 'checked' : ''}><span>${name}</span></label>`).join(' ');
		const groupOpts = (groups.length ? groups : [{ id: '0', name: tx('wszystkie', 'all') }]).map(g =>
			`<option value="${esc(g.id)}" ${String(g.id) === String(s.group) ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
		const incomings = pageIncomingsHtml();
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small> <span style="float:right;font-size:12px">${tx(`Zegar gry`, `Server time`)}: <b id="${NS}_clock"></b></span></h3>
				<table class="vis pk-form" style="width:100%">
					<tr><th colspan="2">${tx('Cel', 'Target')}: ${esc(target.name)} (${target.x}|${target.y})</th></tr>
					<tr><td style="width:110px">${tx('Rodzaj', 'Type')}</td><td>
						<label title="${tx('wszystkie wioski wchodzą o tej samej godzinie', 'all villages arrive at the same time')}"><input type="radio" name="${NS}_mode" value="atak" ${s.mode === 'atak' ? 'checked' : ''}> <b>${tx('Atak', 'Attack')}</b></label>
						<label title="${tx('wsparcie między szlachciców wroga', 'support between the enemy nobles')}"><input type="radio" name="${NS}_mode" value="klin" ${s.mode === 'klin' ? 'checked' : ''}> <b>${tx('Klin', 'Snipe')}</b></label></td></tr>
					<tr><td style="vertical-align:top">${s.mode === 'klin' ? tx('Atak wroga', 'Enemy attack') : tx('Wejście', 'Arrival')}</td><td>
						<input type="text" id="${NS}_ldate" value="${esc(state.ldate || todayStr())}" placeholder="${tx('dd.mm.rrrr', 'dd.mm.yyyy')}" inputmode="decimal" style="width:80px" title="${tx('data (czas serwera), np. 30.12', 'date (server time), e.g. 30.12')}">
						${[[0, tx('dziś', 'today')], [1, tx('jutro', 'tomorrow')]].map(([k, name]) => `<a href="#" class="pk-btn ${NS}_day" data-n="${k}">${name}</a>`).join(' ')}
						<input type="text" id="${NS}_ltime" value="${esc(noZeroMs(splitLanding(s.landing)[1]))}" placeholder="${tx('gg:mm:ss', 'hh:mm:ss')}" inputmode="decimal" style="width:80px" title="${tx('godzina (czas serwera), np. 201530 albo 20:15:30', 'time (server time), e.g. 201530 or 20:15:30')}">
						<small>${tx('wystarczą cyfry: 2015 = 20:15', 'digits are enough: 2015 = 20:15')}</small>
						<span class="pk-klinonly"><small id="${NS}_fetchinfo">${infoHtml(state.info)}</small>
						<div id="${NS}_own">${incomings}</div>
						<a href="#" id="${NS}_pastelink" style="${incomings ? '' : 'display:none'}">[${tx('wklej ataki', 'paste attacks')}]</a>
						<textarea id="${NS}_incomings" rows="2" style="width:98%;margin-top:4px;${incomings ? 'display:none' : ''}" placeholder="${tx('albo wklej tu ataki z Przybywających lub prośbę o wsparcie', 'or paste attacks from Incoming or a support request')}"></textarea></span></td></tr>
					<tr class="pk-atakonly"><td>${tx('Szlachcice', 'Nobles')}</td><td><img src="${image_base}unit/unit_snob.webp" alt="" style="vertical-align:middle"> ${tx('z każdej wioski', 'from each village')}: <input type="text" id="${NS}_nobles" value="${s.nobles}" style="width:25px">
						${[0, 1, 2, 3, 4, 5].map(k => `<a href="#" class="pk-btn ${NS}_nq" data-n="${k}">${k ? k : tx('sam off', 'nuke only')}</a>`).join(' ')}
						<span id="${NS}_reservebox" style="${reserveShown(s) ? '' : 'display:none'}"><br>${tx('zostaw eskortę dla szlachciców:', 'keep escort for nobles:')} <input type="text" id="${NS}_reserve" value="${s.reserve}" style="width:25px">
						${[0, 1, 2, 3, 4, 5].map(k => `<a href="#" class="pk-btn ${NS}_rq" data-n="${k}">${k}</a>`).join(' ')}
						</span>
						${escortInputs(s, 'first')}${escortInputs(s, 'next')}</td></tr>
					<tr><td style="vertical-align:top">${tx('Wojska', 'Troops')}</td><td>
						<div style="margin:2px 0 4px -6px">${presets}</div><div class="pk-units">${unitBoxes}</div>
						<input type="radio" name="${NS}_preset" value="custom" ${s.preset === 'custom' ? 'checked' : ''} style="display:none"></td></tr>
					<tr><td>${tx('Wioski', 'Villages')}</td><td>${tx('grupa', 'group')} <select id="${NS}_group">${groupOpts}</select>
						<span class="pk-atakonly">&nbsp; ${tx('min. populacja', 'min. population')} <input type="text" id="${NS}_minpop" value="${s.minPop}" style="width:50px"></span></td></tr>
				</table>
				<div id="${NS}_out" style="margin-top:6px"></div>
			</div>`);
		$(`#${NS} .pk-klinonly`).toggle(s.mode === 'klin');
		$(`#${NS} .pk-atakonly`).toggle(s.mode === 'atak');
		const dateBox = $(`#${NS}_ldate`), timeBox = $(`#${NS}_ltime`);
		const readLanding = () => {
			const time = fullTime(timeBox.val(), document.activeElement !== timeBox[0]);
			if (!time) { return ''; }
			const typed = fullDate(dateBox.val(), document.activeElement !== dateBox[0]);
			const date = state.dateManual && typed ? typed : autoDate(time);
			if (date !== String(dateBox.val()).trim() && document.activeElement !== dateBox[0]) { dateBox.val(date); }
			state.ldate = date;
			return `${date.replace(/\s+/g, '')} ${time.replace(/\s+/g, '')}`;
		};
		const setInfo = text => { state.info = text; $(`#${NS}_fetchinfo`).html(infoHtml(text)); };
		const checkedUnits = () => $(`.${NS}_unit`).filter(function () { return this.checked; }).map(function () { return this.value; }).get();
		const readEscort = kind => {
			const e = {};
			$(`.${NS}_esc[data-kind=${kind}]`).each(function () { const c = num(this.value, 0); if (c > 0) { e[this.dataset.unit] = c; } });
			return e;
		};
		const read = () => ({
			mode: $(`input[name=${NS}_mode]:checked`).val() || 'atak',
			landing: readLanding(), dayPicked: !!state.dateManual, fromTrain: !!state.fromTrain,
			nobles: Math.min(num($(`#${NS}_nobles`).val(), DEFAULTS.nobles), 10),
			reserve: Math.min(num($(`#${NS}_reserve`).val(), 0), 10),
			escortFirst: readEscort('first'), escort: readEscort('next'),
			minPop: num($(`#${NS}_minpop`).val(), 0), group: String($(`#${NS}_group`).val()),
			preset: $(`input[name=${NS}_preset]:checked`).val() || 'off',
			offUnits: checkedUnits(), own: state.own || state.s.own, byMode: state.s.byMode,
			klinFor: state.s.mode === 'klin' ? state.target.id : state.s.klinFor
		});
		const save = () => { state.s = read(); state.last = JSON.stringify(state.s); storageSet('ustawienia', state.s); };
		// zmiana ustawień: przelicz
		// data i godzina wpisane albo wklejone razem do jednego okienka
		const splitBoth = (box, done) => {
			const m = String(box.value).trim().match(/^(\d{1,2}[.,/-]\d{1,2}(?:[.,/-]\d{2,4})?)[.,]?\s+(\d{3,6}|\d{1,2}[:.]\d{2}(?:[:.]\d{2}\S*)?)$/);
			if (!m || !done) { return; }
			const year = Number(todayStr().slice(6));
			if (box === dateBox[0] && [year, year + 1].includes(Number(m[2]))) { dateBox.val(fullDate(`${m[1].replace(/[.,/-]$/, '')}.${m[2]}`)); return; }   // „30.12 2027” w dacie to rok
			dateBox.val(fullDate(m[1])); timeBox.val(fullTime(m[2], true)); state.dateManual = true;
		};
		$('#' + NS).on('input change', 'table:first input', function (e) {
			if (this === dateBox[0]) { state.dateManual = String(this.value).trim() !== ''; }
			if ((this === dateBox[0] || this === timeBox[0]) && e.type === 'input') { state.fromTrain = false; }
			if (this === dateBox[0] || this === timeBox[0]) { splitBoth(this, /paste/i.test((e.originalEvent || {}).inputType)); }
			const modeChanged = this.name === `${NS}_mode` || this.name === `${NS}_preset`;
			// własne 1 / 2: pierwszy wybór bierze zaznaczone teraz ikony, a każda zmiana ikon od razu się zapamiętuje
			const chosen = $(`input[name=${NS}_preset]:checked`).val(), isOwn = chosen in state.s.own;
			const remember = () => { state.own = Object.assign({}, state.own || state.s.own, { [chosen]: checkedUnits() }); };
			if (this.name === `${NS}_preset` && isOwn && !state.s.own[chosen]) { remember(); }
			if ($(this).hasClass(`${NS}_unit`)) {
				if (isOwn) { remember(); } else { $(`input[name=${NS}_preset][value=custom]`).prop('checked', true); }
			}
			let next = read();
			if (this === dateBox[0]) { state.ldate = fullDate(this.value); }   // bez godziny lista się nie zmienia, ale datę trzeba zapamiętać
			markButtons(next);
			if (next.mode !== state.s.mode) {
				next = switchMode(Object.assign({}, next, { mode: state.s.mode }), next.mode, state.target.id);
				const day = !state.s.landing && state.dateManual ? state.ldate : '';   // dzień wybrany, zanim gracz wpisał godzinę
				syncDate(state, next); state.info = '';
				if (day && !next.landing) { state.ldate = day; state.dateManual = true; }
				if (next.mode === 'klin') { next = fillTrain(state, Object.assign({}, next, { klinFor: state.target.id })); }
			}
			if (!modeChanged && JSON.stringify(next) === state.last) { return; }   // samo wyjście z pola: nie odświeżaj, bo przepadłoby kliknięcie w atak
			state.s = next; state.last = JSON.stringify(next); storageSet('ustawienia', state.s);
			$(`#${NS}_reservebox`).toggle(reserveShown(state.s));
			const kinds = escortKinds(state.s);
			$(`#${NS} .${NS}_escrow`).each(function () { $(this).toggle(kinds[this.dataset.kind]); });
			if (modeChanged) { render(state); return; }
			draw(state);
		});
		// telefon może nie zabrać kursora z okienka po stuknięciu w przycisk
		const leaveBox = () => { if ($(document.activeElement).is(`#${NS} input[type=text]`)) { document.activeElement.blur(); } };
		// po wyjściu z okienka pokaż pełną datę i godzinę
		$('#' + NS).on('keydown', `#${NS}_ltime, #${NS}_ldate`, function (e) { if (e.key === 'Enter') { this.blur(); } });
		$('#' + NS).on('focusout', `#${NS}_ltime, #${NS}_ldate`, () => setTimeout(() => {
			[timeBox[0], dateBox[0]].filter(box => box !== document.activeElement).forEach(box => splitBoth(box, true));
			if (document.activeElement !== timeBox[0]) { timeBox.val(fullTime(timeBox.val(), true)); }
			if (document.activeElement !== dateBox[0]) { dateBox.val(fullDate(dateBox.val())); }
			timeBox.trigger('change');
			if ($(`#${NS}_out`).hasClass('pk-wait')) { draw(state); }
		}));
		$('#' + NS).on('click', `.${NS}_day`, function (e) {
			e.preventDefault(); leaveBox();
			dateBox.val(todayStr(Number($(this).data('n')))).trigger('input');
		});
		// po wyjściu z okienka pokaż liczbę, dla której naprawdę liczona jest lista (puste, litery, za dużo)
		$('#' + NS).on('focusout', `#${NS}_nobles, #${NS}_reserve, #${NS}_minpop, .${NS}_esc`, function () {
			const used = { [`${NS}_nobles`]: state.s.nobles, [`${NS}_reserve`]: state.s.reserve, [`${NS}_minpop`]: state.s.minPop };
			this.value = this.id in used ? used[this.id] : state.s[ESCORTS[this.dataset.kind]][this.dataset.unit] || 0;
		});
		$('#' + NS).on('click', `.${NS}_escmore`, function (e) {
			e.preventDefault();
			const box = $(this).siblings(`.${NS}_escother`).toggle();
			$(this).text(box.is(':visible') ? tx('[więcej ▲]', '[more ▲]') : tx('[więcej ▼]', '[more ▼]'));
		});
		// szybki wybór liczby szlachciców: 3 / 4 / 5 (albo wpisz dowolną w polu)
		$('#' + NS).on('click', `.${NS}_nq`, function (e) {
			e.preventDefault(); leaveBox();
			$(`#${NS}_nobles`).val($(this).data('n')).trigger('input');
		});
		$('#' + NS).on('click', `.${NS}_rq`, function (e) {
			e.preventDefault(); leaveBox();
			$(`#${NS}_reserve`).val($(this).data('n')).trigger('input');
		});
		// wklejenie ataków wpisuje godzinę (także gdy wcześniej wpisano ją ręcznie – wklejka to świadomy wybór)
		const fillFromIncomings = () => {
			const found = lastNobleTime($(`#${NS}_incomings`).val(), state.target);
			const t = found && found.text;
			if (!t) { setInfo($(`#${NS}_incomings`).val().trim() ? tx('nie znalazłem ataków na tę wioskę', 'no attacks on this village found') : ''); return; }
			const [d, tm] = splitLanding(t);
			$(`#${NS}_ldate`).val(d); $(`#${NS}_ltime`).val(noZeroMs(tm));
			state.ldate = d; state.dateManual = true; state.fromTrain = false;
			setInfo(found.kareta ? TRAIN_INFO : tx('bez karety – ostatni atak', 'no noble train – last attack'));
			save();
			draw(state);
		};
		$('#' + NS).on('input', `#${NS}_ltime, #${NS}_ldate`, () => { setInfo(''); });
		$('#' + NS).on('click', `#${NS}_pastelink`, function (e) {
			e.preventDefault();
			$(this).hide();
			$(`#${NS}_incomings`).show().trigger('focus');
		});
		$('#' + NS).on('input', `#${NS}_incomings`, fillFromIncomings);
		$('#' + NS).on('click', `.${NS}_ownpick`, function (e) {
			e.preventDefault();
			if (Number($(this).attr('data-ms')) > 0) { exactLanding[String($(this).data('time')).trim()] = Number($(this).attr('data-ms')); }   // ten atak, nie inny o tej samej godzinie
			const [d, tm] = splitLanding(String($(this).data('time')));
			$(`#${NS}_ldate`).val(d); $(`#${NS}_ltime`).val(noZeroMs(tm));
			state.ldate = d; state.dateManual = true; state.fromTrain = false;
			setInfo(String($(this).data('info') || ''));
			save();
			draw(state);
		});
		$('#' + NS).on('change', `#${NS}_group`, async () => {
			save();
			// liczy się tylko ostatnio wybrana grupa; dopóki się nie wczyta, zamiast listy jest komunikat
			const group = state.s.group, request = state.request = (state.request || 0) + 1, failed = tx('nie udało się wczytać wojsk.', 'could not load the troops.');
			state.message = `<p>${tx('Wczytuję wojska z grupy…', 'Loading troops of the group…')}</p>`;
			draw(state);
			try {
				const data = await loadVillages(group);
				if (request !== state.request) { return; }
				Object.assign(state, data, { message: '' });
			} catch (ex) {
				if (request !== state.request) { return; }
				state.message = `<p style="color:#b00"><b>${esc(typeof ex === 'string' ? ex : failed)}</b> <a href="#" id="${NS}_retry">[${tx('spróbuj ponownie', 'try again')}]</a></p>`;
			}
			draw(state);
		});
		$('#' + NS).on('click', `#${NS}_retry`, e => { e.preventDefault(); $(`#${NS}_group`).trigger('change'); });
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
			if (state.fromTrain) { state.fromTrain = false; save(); }   // rozkaz już kliknięty: przy powrocie ma być ta sama godzina
			markOpened(state, Number($(this).data('id')));
		});
		const start = read();   // punkt odniesienia: samo wejście do okienka i wyjście niczego nie odświeża
		state.last = JSON.stringify(start); state.s = Object.assign({}, state.s, { landing: start.landing });
		draw(state);
		startClock(state);
	}

	const unitHeads = () => UNITS.filter(n => game_data.units.includes(n));
	// na zielono liczba, która naprawdę idzie (bez zostawionej eskorty); na szaro wojska, które zostają
	const unitCells = (v, sent) => unitHeads().map(n => {
		const have = v.units[n] || 0;
		return sent[n] ? `<td class="num pk-off" title="${tx('w wiosce', 'in the village')}: ${have}">${sent[n]}</td>` : `<td class="num ${have ? 'pk-rest' : 'pk-zero'}">${have}</td>`;
	}).join('');
	// otwarte ataki (dla celu, godziny i trybu) – pamiętane, bo klik otwiera Plac i strona z listą znika
	const openedKey = state => `${state.target.id}_${landingMs(state.s.landing)}_${state.s.mode}`;
	const openedList = state => [].concat((storageGet('otwarte') || {})[openedKey(state)] || []);
	function markOpened(state, id) {
		const all = storageGet('otwarte') || {}, key = openedKey(state), list = openedList(state);
		delete all[key];
		const last = Object.entries(all).slice(-9);   // pamiętaj 10 ostatnich planów
		storageSet('otwarte', Object.fromEntries([...last, [key, list.includes(id) ? list : [...list, id]]]));
		$(`#${NS} .pk-cmd[data-id="${id}"]`).addClass('pk-done').closest('tr').addClass('pk-donerow');
		tick();
	}
	const villageCell = r => `<td class="pk-name" title="${fields(r.dist)}"><b>${esc(r.v.name)}</b> (${r.v.x}|${r.v.y}) ${r.v.continent}</td>`;
	const cmdCell = (c, v, target, label, done) => `<td class="pk-time">${fmtShort(c.send)}</td><td class="pk-time"><span class="pk-cd"></span></td>
		<td class="pk-cmd${done ? ' pk-done' : ''}" data-send="${c.send}" data-id="${v.id}"><a class="${NS}_go" data-id="${v.id}" href="${placeLink(v, target, c.units)}"><b>${label}</b></a> <span class="pk-tick" title="${tx('kliknięte – sprawdź, czy wysłane', 'clicked – check that it was sent')}">✓</span></td>`;

	// Gdy część wiosek nie zdąży: od kiedy zdążą (w Klinie godzina jest z góry narzucona)
	function lateInfo(sends, shown, landing, klin) {
		if (klin || shown === sends.length) { return ''; }
		const from = send => fmtShort(Math.ceil((nowMs() + landing - send) / 60000) * 60000).slice(0, 11);
		return `${shown ? '' : ` · ${tx('najwcześniej', 'earliest')}: <b>${from(Math.max(...sends))}</b>`} · ${tx('wszystkie od', 'all from')}: <b>${from(Math.min(...sends))}</b>`;
	}

	// ciemna ramka przy wybranych przyciskach: dziś / jutro i liczby szlachciców
	function markButtons(s) {
		const day = fullDate($(`#${NS}_ldate`).val());
		const mark = (cls, chosen) => $(`#${NS} .${NS}_${cls}`).each(function () { $(this).toggleClass('pk-on', chosen(Number($(this).data('n')))); });
		mark('day', n => todayStr(n) === day);
		mark('nq', n => n === s.nobles);
		mark('rq', n => n === s.reserve);
	}

	function draw(state) {
		const { s, target, speeds } = state;
		markButtons(s);
		const villages = state.villages.filter(v => v.x !== target.x || v.y !== target.y);   // z wioski celu nie da się wysłać do niej samej
		const out = $(`#${NS}_out`);
		if (state.message) { out.html(state.message); return; }
		const landing = landingMs(s.landing);
		// w trakcie wpisywania godziny lista zostaje przygaszona, żeby strona nie skakała
		const typing = landing === null && out.find('.pk-list').length > 0 && [`${NS}_ltime`, `${NS}_ldate`].includes((document.activeElement || {}).id);
		out.toggleClass('pk-wait', typing);
		if (typing) { return; }
		if (!s.landing) { out.html(`<p>${s.mode === 'klin' && $(`#${NS}_own`).text() ? tx('Wybierz atak albo wpisz godzinę.', 'Pick an attack or enter the time.') : tx('Wpisz godzinę.', 'Enter the time.')}</p>`); return; }
		if (landing === null) { out.html(`<p style="color:#b00"><b>${tx('Wpisz datę i godzinę, np. 27.11.2026 20:15:30', 'Enter date and time, e.g. 27.11.2026 20:15:30')}</b></p>`); return; }
		const cmdHeads = `<th>${tx('Czas wyjścia', 'Send at')}</th><th>${tx('Za', 'In')}</th><th>${tx('Rozkaz', 'Command')}</th>`;
		const heads = unitHeads().map(n => `<th><img src="${image_base}unit/unit_${n}.webp" title="${UNIT_NAME[n]}" alt="${LABEL[n]}"></th>`).join('');
		const opened = openedList(state);
		const klin = s.mode === 'klin', nobles = klin ? 0 : s.nobles;
		// jeden kształt wiersza dla klina, samego offa i karety: { v, dist, pop, cmd }
		const all = nobles > 0 ? planKarety(villages, target, s, speeds, landing)
			: planAttacks(villages, target, s, speeds, landing, klin ? 0 : s.reserve).map(r => ({ v: r.v, dist: r.dist, pop: r.off.pop, off: r.off, cmd: r.off }));
		const inTime = () => all.filter(r => r.cmd.send > nowMs());
		const rows = inTime();
		state.bb = () => (nobles > 0 ? bbKarety(inTime(), target, s, landing)
			: bbAttacks(inTime(), target, landing, klin ? tx('klin – wejście', 'snipe – arrival') : tx('wejście', 'arrival')));
		const label = klin ? tx('Klin', 'Snipe') : nobles === 0 ? tx('Atak', 'Attack')
			: nobles === 1 ? tx('Atak ze szl.', 'Attack + noble') : tx(`Kareta (${nobles})`, `Noble train (${nobles})`);
		// tylko uwagi, które chronią przed złą wysyłką
		const notes = [];
		if (state.unread) { notes.push(`<b>${tx(`Nie odczytałem ${state.unread === 1 ? '1 wioski' : state.unread + ' wiosek'} z Przeglądu wojsk.`, `${state.unread} ${state.unread === 1 ? 'village' : 'villages'} could not be read from the troops overview.`)}</b>`); }
		if (klin) {
			notes.push(tx('Wyślij jako <b>Wsparcie</b>.', 'Send as <b>Support</b>.'));
			if (all.some(r => r.cmd.units.knight)) { notes.push(tx('Z rycerzem godzina zgadza się tylko dla Wsparcia.', 'With a paladin the time is right only for Support.')); }
		}
		if (nobles > 1) { notes.push(tx('Rozkaz wpisuje off i 1. szlachcica. Pozostałych z eskortą dodaj na Placu.', 'The command fills in the nuke and the 1st noble. Add the others with escort at the rally point.')); }
		const none = all.length ? tx('Żadna wioska nie zdąży.', 'No village can arrive in time.')
			: nobles > 1 ? tx(`Żadna wioska nie ma ${nobles} szlachciców z eskortą (${escortText(s) || '0'} na każdego następnego).`, `No village has ${nobles} nobles with escort (${escortText(s) || '0'} for each further one).`)
			: nobles === 1 ? tx('Żadna wioska nie ma szlachcica z tymi wojskami.', 'No village has a noble with these troops.')
			: !klin && s.minPop > 0 ? tx('Żadna wioska nie ma tylu wojsk.', 'No village has that many troops.') : tx('Żadna wioska nie ma tych wojsk.', 'No village has these troops.');
		const lateNow = live => (all.length ? lateInfo(all.map(r => r.cmd.send), live ? $(`#${NS} .pk-cmd`).length : rows.length, landing, klin) : '');
		const late = `<span class="pk-lateinfo">${lateNow()}</span>`;
		tick.late = () => lateNow(true);   // te godziny przesuwają się z czasem, tick() odświeża je co minutę
		if (!rows.length) { out.html(`<p style="margin:0"><b>${none}</b>${late}${state.unread ? ' ' + notes[0] : ''}</p>`); return; }
		out.html(`<p style="margin:0 0 4px 0">${tx('Zdążą wioski', 'Villages in time')}: <b class="pk-count">${rows.length}</b> ${tx('z', 'of')} ${all.length} · ${tx('wejście', 'arrival')} <b>${fmtFull(landing)}</b>${late} · <a href="#" id="${NS}_bb">[${tx('rozpiska BB', 'BB code list')}]</a></p>
			<div id="${NS}_bbbox" style="display:none;margin:4px 0"><textarea rows="5" style="width:98%" readonly></textarea><br>
				<small>${tx('Skopiowane do schowka (jeśli przeglądarka pozwoliła).', 'Copied to the clipboard (if the browser allowed it).')}</small></div>
			${notes.length ? `<p style="margin:0 0 4px 0">${notes.join(' ')}</p>` : ''}
			<div class="pk-list"><table class="vis" style="width:100%"><tr><th>${tx('Wioska', 'Village')}</th>${heads}<th>Pop.</th>${cmdHeads}</tr>
			${rows.map(r => `<tr class="${opened.includes(r.v.id) ? 'pk-donerow' : ''}">${villageCell(r)}${unitCells(r.v, nobles > 1 ? Object.assign({}, r.cmd.units, { snob: nobles }) : r.cmd.units)}<td class="num">${r.pop}</td>
				${cmdCell(r.cmd, r.v, target, label, opened.includes(r.v.id))}</tr>`).join('')}</table></div>`);
		tick();
	}

	// odliczanie: jedna pętla na stronę, tylko wyświetla czas; wiersze z zapasem ponad minuty raz na sekundę, bliskie co 0,1 s
	function tick() {
		const now = nowMs(), second = Math.floor(now / 1000), all = second !== tick.second;
		let removed = false;
		tick.second = second;
		$(`#${NS}_clock`).text(noMs(fmtTime(now)));
		if (Math.floor(now / 60000) !== tick.minute) {
			tick.minute = Math.floor(now / 60000);
			if (tick.late) { $(`#${NS} .pk-lateinfo`).html(tick.late()); }
		}
		$(`#${NS} .pk-cmd`).each(function () {
			const left = Number(this.dataset.send) - now;
			if (!all && left > 60000 && this.dataset.shown) { return; }
			this.dataset.shown = '1';
			if (left < -60000) {   // spóźnione znikają po minucie
				removed = true;
				$(this).closest('tr').remove();
				$(`#${NS} .pk-count`).text($(`#${NS} .pk-cmd`).length);
				return;
			}
			$(this).closest('tr').find('.pk-cd').text(fmtLeft(left)).toggleClass('pk-soon', left > 0 && left < 10000).toggleClass('pk-late', left < 0);
		});
		return removed && !$(`#${NS} .pk-cmd`).length;   // zniknął ostatni wiersz
	}
	function startClock(state) {
		let day = todayStr();
		if (window[NS + '_timer']) { clearInterval(window[NS + '_timer']); }
		window[NS + '_timer'] = setInterval(() => { if (!$('#' + NS).length) { clearInterval(window[NS + '_timer']); return; } if (tick()) { draw(state); } if (day !== todayStr()) { day = todayStr(); markButtons(state.s); } }, 100);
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
		// gdy zapamiętana grupa się nie wczyta (np. już jej nie ma), wróć do wszystkich wiosek
		let groupLost = false;
		const villagesOf = group => loadVillages(group).catch(ex => { if (group === '0') { throw ex; } saved.group = '0'; groupLost = true; return loadVillages('0'); });
		const [speeds, data] = await Promise.all([unitSpeeds(), villagesOf(String(saved.group))]);
		if (groupLost) { notify(`${NAME}: ${tx('nie udało się wczytać zapamiętanej grupy – pokazuję wszystkie wioski.', 'could not load the saved group – showing all villages.')}`); }
		// kareta na własną wioskę: od razu Klin z gotową godziną (na cudzej wiosce mogą to być własne ataki, więc trybu nie zmieniamy)
		const owner = ($('#content_value a[href*="screen=info_player"]').first().attr('href') || '').match(/[?&]id=(\d+)/);
		const own = target.own || (owner && owner[1] === String(game_data.player.id));
		const state = { target, speeds, villages: data.villages, groups: data.groups, unread: data.unread };
		const s = freshLanding(target.own || (own && findTrain()) ? switchMode(saved, 'klin', target.id) : saved, target.id);
		syncDate(state, s);
		render(Object.assign(state, { s: s.mode === 'klin' ? fillTrain(state, s) : s }));
	}

	if (Date.now() - (window[NS + '_lastRun'] || 0) < 500) { return; } // gra potrafi wykonać skrót dwa razy naraz
	window[NS + '_lastRun'] = Date.now();
	main().catch(ex => {
		notify(NAME + ': ' + (typeof ex === 'string' ? ex : ex && ex.message ? tx('błąd', 'error') + ' – ' + ex.message : tx('gra nie odpowiedziała – uruchom skrypt ponownie.', 'the game did not respond – run the script again.')), 'ErrorMessage');
		console.error(NAME, ex);
	});
})();

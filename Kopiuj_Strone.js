/*
 * Kopiuj Stronę v1.0.8
 * Autor: Mavionis
 *
 * Kopiuje do schowka dane otwartej strony gry, żeby gracz mógł je sam wkleić do planera plemienia
 * zamiast zapisywać stronę przez Ctrl+S. Skrypt niczego nie analizuje – rozpoznawanie i liczenie robi planer.
 * Format kopii: nexus-page-v1 (czyta go planer TW Nexus).
 *
 * Czyta tylko stronę, która jest już otwarta: żadnych zapytań do serwera, żadnego wysyłania danych,
 * żadnych cookies i żadnego zapisu w przeglądarce. Strona gry pozostaje bez zmian (poza panelem skryptu).
 * Działa tylko na stronach, które planer czyta (lista PAGES) – np. nie na Poczcie ani na forum.
 *
 * Kopia zawiera wyłącznie:
 *  - treść strony (#content_value, w aplikacji #mobileContent) – bez czatu, menu, paska szybkiego dostępu,
 *    stopki i paneli skryptów z tego repozytorium,
 *  - licznik nadchodzących ataków oraz zegar serwera z chwili wczytania strony (teksty „dzisiaj/jutro” są z tej chwili;
 *    czas z Timing.initial_server_time i server_utc_diff, a nie z zegara na stronie, który gra przesuwa i potrafi zatrzymać),
 *  - wybrane pola game_data (świat, konto, data rozpoczęcia gry, ekran, czas wczytania) i wybrane parametry adresu – bez tokenów,
 *  - same dane (argumenty JSON) z wywołań, które planer czyta: RelicSystem.Inventory.init, BuildingStatue.receiveKnightsData,
 *    BuildingStatue.initImmutables, FlagsScreen.setFlagCounts, Accountmanager.initTroopManagement – bez reszty skryptu,
 *    oraz bloki danych JSON z treści strony.
 * Z kopii usuwa skrypty strony, style, szablony, pola tekstowe, ukryte pola, atrybuty zdarzeń i atrybuty z tokenami,
 * komentarze oraz tokeny sesji (h, csrf, hash) w adresach i polach danych. Na końcu szuka w całej kopii znanych
 * wartości tokenów (game_data.csrf, csrf_token, confirmation_skipping_hash, ukryte pola): jeśli któraś zostanie
 * w nierozpoznanym miejscu, skrypt niczego nie kopiuje i pokazuje błąd (nie zmienia treści na ślepo).
 * Ograniczenie: panele skryptów spoza tego repozytorium, otwarte w treści strony, mogą zostać w kopii.
 */
(function () {
	'use strict';

	const NAME = 'Kopiuj Stronę';
	const VERSION = 'v1.0.8';
	const FORMAT = 'nexus-page-v1';
	const NS = 'KopiujStrone';
	const TOKEN = /((?:[?&](?:amp;)?|\\u0026)(?:h|csrf|hash)=)[^&"'\s<>#\\]*/gi;  // tokeny w adresach
	const SECRET_KEY = /^(?:h|csrf|csrf_token|hash|token|confirmation_skipping_hash)$/i; // pola z tokenami w danych JSON
	const SECRET_ATTR = /csrf|(?:^|-)(?:token|hash)$|^data-h$/i;                   // atrybuty z tokenami
	// Wywołania, z których planer czyta dane. Kopiowane są tylko ich argumenty JSON, nie cały skrypt.
	const DATA_CALLS = ['RelicSystem.Inventory.init(', 'BuildingStatue.receiveKnightsData(', 'BuildingStatue.initImmutables(', 'FlagsScreen.setFlagCounts(', 'Accountmanager.initTroopManagement('];
	// Parametry adresu potrzebne planerowi (t = zastępstwo).
	const PAGE_PARAMS = ['village', 'screen', 'mode', 'group', 'type', 't', 'page', 'view', 'id'];
	// Panele skryptów Mavionis, które mogą być otwarte w treści strony (id panelu i jego elementów: <id>_…).
	const PANELS = [NS, 'KontrolaAtakow', 'LicznikFejkow', 'NumeratorWiosek', 'PlanerAtakow', 'PlanerMonet', 'RowneZbieractwo', 'Zbieracz_Surowcow', 'po-planner-v1'];
	// Strony, które planer czyta: ekran → dozwolone tryby (null = każdy tryb – planer sam rozpoznaje widok, '' = bez trybu).
	// Ustawienia → Udostępnianie rozkazów dojdą, gdy planer zacznie je czytać.
	const PAGES = {
		overview_villages: ['units', 'commands', 'incomings', 'prod', 'buildings', 'groups'],
		relic_system: null, flags: ['', 'overview'], snob: null, report: null,
		ally: ['reservations', 'contracts'], am_troops: null, am_village: ['', 'template'], am_warehouse: null,
		statue: ['overview']
	};

	// Tabele przeglądów i ich tryby
	const TABLES = { units_table: 'units', commands_table: 'commands', incomings_table: 'incomings', production_table: 'prod', buildings_table: 'buildings', group_assign_table: 'groups' };

	const notify = (msg, type = 'InfoMessage') => { if (typeof UI !== 'undefined' && UI[type]) { UI[type](msg); } else { alert(msg); } };
	const rootOf = d => d.querySelector('#content_value') || d.querySelector('#mobileContent');

	if (typeof game_data === 'undefined' || !game_data.player || !rootOf(document)) {
		notify(`${NAME}: uruchom skrypt na stronie gry (np. Przegląd → Wojska, Rozkazy, Produkcja).`, 'ErrorMessage');
		return;
	}
	if (document.getElementById(NS)) { return; } // panel już otwarty (gra potrafi wykonać skrót dwa razy)

	const strip = s => String(s).replace(TOKEN, '$1X');
	// Tylko adresy: zwykły tekst (np. nick „Nick?h=Alex”) zostaje bez zmian – token w nim i tak zablokuje kopię.
	const looksUrl = s => /^\s*(?:https?:\/\/|\/|\?|game\.php)|game\.php\?/i.test(s);
	const stripUrl = s => (looksUrl(s) ? strip(s) : s);
	// JSON w komentarzu HTML: „<”, „>” i „-” zakodowane, żeby nazwa gracza nie mogła zamknąć komentarza.
	const safeJson = v => JSON.stringify(v).replace(/[<>-]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
	const empty = v => v === undefined || v === null || v === '';
	const param = (href, key) => { try { return new URL(href, location.href).searchParams.get(key); } catch (e) { return null; } };

	// Ekran, tryb i grupa strony. game_data.mode bywa null, choć strona ma tryb (np. Rozkazy) – wtedy tryb z adresu,
	// a gdy go tam nie ma, z zaznaczonej zakładki przeglądu. Grupa: z game_data, awaryjnie z adresu albo zaznaczonej grupy.
	// Sprzeczne źródła opisujące wyświetlony widok (game_data a zaznaczona zakładka/grupa) → konflikt, bez kopii.
	function pageInfo() {
		const url = new URLSearchParams(location.search);
		const word = v => (typeof v === 'string' && /^[a-z_]+$/.test(v) ? v : '');
		const digits = v => (/^\d+$/.test(String(v ?? '')) ? String(v) : '');
		const screen = word(game_data.screen) || word(url.get('screen'));
		const tab = document.querySelector('#overview_menu td.selected a[href]');
		const fromTab = tab ? word(param(tab.getAttribute('href'), 'mode')) : '';
		let mode = word(game_data.mode), conflict = false;
		if (mode) {
			conflict = !!(fromTab && fromTab !== mode);
		} else {
			const fromUrl = word(url.get('mode'));
			// aplikacja na telefonie: adres bywa bez trybu, a zakładek nie ma – wtedy tryb z tabeli przeglądu
			const fromTable = screen === 'overview_villages' ? Object.keys(TABLES).find(id => document.getElementById(id)) : '';
			mode = fromUrl || fromTab || (fromTable ? TABLES[fromTable] : '');
			conflict = !!(fromUrl && fromTab && fromUrl !== fromTab);
		}
		const chosenEl = rootOf(document).querySelector('strong.group-menu-item[data-group-id]');
		const chosen = chosenEl ? digits(chosenEl.getAttribute('data-group-id')) : '';
		let group = digits(game_data.group_id);
		if (group) {
			conflict = conflict || !!(chosen && chosen !== group);
		} else {
			const fromUrl = digits(url.get('group'));
			group = fromUrl || chosen;
			conflict = conflict || !!(fromUrl && chosen && fromUrl !== chosen);
		}
		const modes = Object.prototype.hasOwnProperty.call(PAGES, screen) ? PAGES[screen] : undefined;
		return { screen, mode, group, conflict, allowed: modes === null || (Array.isArray(modes) && modes.includes(mode)) };
	}
	const page = pageInfo();

	// Tylko pola game_data, których planer używa do rozpoznania strony i konta – bez csrf i innych tokenów.
	function meta(page, clock) {
		const g = game_data, p = g.player || {}, v = g.village || {};
		const pick = (o, keys) => Object.fromEntries(keys.filter(k => !empty(o[k]) && typeof o[k] !== 'object').map(k => [k, o[k]]));
		const out = {
			...pick(g, ['world', 'market', 'locale', 'version', 'majorVersion', 'screen', 'mode', 'group_id']),
			...(Array.isArray(g.units) ? { units: g.units.filter(u => typeof u === 'string') } : {}),
			player: pick(p, ['id', 'name', 'sitter', 'ally', 'points', 'villages', 'date_started']), // date_started: ochrona początkujących w planerze
			village: pick(v, ['id', 'name', 'x', 'y', 'coord', 'display_name'])
		};
		if (page.screen) { out.screen = page.screen; }
		if (page.mode) { out.mode = page.mode; }
		if (clock.start) { out.time_generated = clock.start; } // czas wczytania – gra potrafi później podmienić time_generated
		if (page.group) { out.group_id = /^\d+$/.test(String(g.group_id)) ? g.group_id : page.group; }
		return out;
	}

	// Adres strony tylko z parametrami potrzebnymi planerowi; ekran, tryb i grupa – rozstrzygnięte w pageInfo().
	function pagePath(page) {
		const url = new URLSearchParams(location.search), keep = new URLSearchParams();
		const resolved = { screen: page.screen, mode: page.mode, group: page.group };
		PAGE_PARAMS.forEach(k => {
			const v = Object.prototype.hasOwnProperty.call(resolved, k) ? (resolved[k] || null) : url.get(k);
			if (v !== null && /^[\w-]{1,40}$/.test(v)) { keep.set(k, v); }
		});
		return `${location.pathname}?${keep.toString()}`;
	}

	// Znane wartości tokenów tej sesji. Wartości z linków nie są zbierane (link wstawiony przez innego gracza mógłby
	// wskazać dowolne słowo); parametry h/csrf/hash w adresach usuwa wzorzec TOKEN.
	function tokenValues() {
		const main = [game_data.csrf, typeof csrf_token !== 'undefined' ? csrf_token : null, (game_data.player || {}).confirmation_skipping_hash]
			.filter(v => !empty(v)).map(String);
		// Token krótki albo z nietypowymi znakami: nie da się go pewnie wyszukać w kopii – wtedy bez kopii.
		if (main.some(v => !/^[\w-]{6,}$/.test(v))) { throw Error('nietypowy token sesji – kopia zablokowana'); }
		const values = new Set(main);
		document.querySelectorAll('input[type="hidden"][name="h"], input[type="hidden"][name="csrf"], input[type="hidden"][name="hash"]').forEach(el => {
			if (el.value.length >= 6) { values.add(el.value); }
		});
		return [...values];
	}

	// Czas w ms z wartości w sekundach albo w ms; tylko wiarygodne daty (2015–2100).
	const toMs = v => {
		const n = Number(v);
		if (empty(v) || !Number.isFinite(n) || n <= 0) { return null; }
		const ms = Math.round(n < 1e11 ? n * 1000 : n);
		return ms > Date.UTC(2015, 0, 1) && ms < Date.UTC(2100, 0, 1) ? ms : null;
	};
	// Czas wczytania strony: Timing.initial_server_time (gra ustawia go przy wczytaniu i nie zmienia), awaryjnie
	// game_data.time_generated (gra potrafi go później podmienić – wtedy ostrzeżenie). Zegar serwera = ten czas + server_utc_diff.
	// Zegara na stronie skrypt nie używa: gra przestawia datę tylko o 00:00:00, a uśpiona karta albo kliknięcie zatrzymuje zegar.
	function loadClock() {
		const age = Math.max(0, Math.round((Date.now() - performance.timeOrigin) / 1000));
		const timing = typeof Timing !== 'undefined' && Timing ? toMs(Timing.initial_server_time) : null;
		const start = timing || toMs(game_data.time_generated);
		const raw = typeof server_utc_diff !== 'undefined' ? server_utc_diff : null;
		const diff = (typeof raw === 'number' || (typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/.test(raw.trim()))) ? Number(raw) : NaN;
		const source = start ? (timing ? 'Timing' : 'time_generated') : null;
		if (!start || !Number.isFinite(diff) || Math.abs(diff) > 14 * 3600) { return { age, start, source, time: null, date: null, dayChanged: false }; }
		const at = new Date(start + diff * 1000), now = new Date(start + diff * 1000 + age * 1000), two = n => String(n).padStart(2, '0');
		return {
			age, start, source,
			time: `${at.getUTCHours()}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}`, // jak na stronie gry: 7:54:01
			date: `${two(at.getUTCDate())}/${two(at.getUTCMonth() + 1)}/${at.getUTCFullYear()}`,
			dayChanged: at.toISOString().slice(0, 10) !== now.toISOString().slice(0, 10)
		};
	}

	// Ostrzeżenia o czasie strony – w panelu i w komunikacie po kopiowaniu.
	function ageNote(clock) {
		const notes = [];
		if (!clock.time) {
			notes.push('Brak czasu wczytania strony – planer może nie odczytać godzin „dzisiaj/jutro”. Odśwież stronę (F5) i skopiuj ponownie.');
		} else if (clock.source === 'time_generated') {
			notes.push('Szacowany czas wczytania (z danych zapasowych) – może być późniejszy niż rzeczywisty. Przy Nadchodzących, zwłaszcza po północy, odśwież stronę (F5) przed kopiowaniem.');
		}
		if (clock.time && (clock.dayChanged || clock.age > 600)) {
			notes.push(`Zegar w kopii odpowiada ${clock.source === 'Timing' ? '' : 'szacowanej '}chwili wczytania strony (${Math.round(clock.age / 60)} min temu${clock.dayChanged ? ', przed zmianą dnia' : ''}); część danych mogła się od tego czasu zmienić. Jeśli potrzebujesz aktualnych, odśwież stronę (F5) i skopiuj ponownie.`);
		}
		return notes.join(' ');
	}

	// Koniec jednej wartości JSON zaczynającej się na pozycji i (obiekt, tablica, napis, liczba, true/false/null); -1 gdy brak.
	function jsonEnd(t, i) {
		const c = t[i];
		if (c === '{' || c === '[') {
			let depth = 0, quote = false, esc = false;
			for (let j = i; j < t.length; j++) {
				const ch = t[j];
				if (quote) { if (esc) { esc = false; } else if (ch === '\\') { esc = true; } else if (ch === '"') { quote = false; } continue; }
				if (ch === '"') { quote = true; } else if (ch === '{' || ch === '[') { depth++; } else if ((ch === '}' || ch === ']') && --depth === 0) { return j + 1; }
			}
			return -1;
		}
		if (c === '"') {
			for (let j = i + 1, esc = false; j < t.length; j++) { const ch = t[j]; if (esc) { esc = false; } else if (ch === '\\') { esc = true; } else if (ch === '"') { return j + 1; } }
			return -1;
		}
		const m = t.slice(i, i + 40).match(/^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/);
		return m ? i + m[0].length : -1;
	}
	// Argumenty jednego wywołania od pozycji i: kolejne wartości JSON, każda zakończona przecinkiem albo „)”.
	// Wartość, po której stoi coś innego (np. „1+2”, „[1].concat(…)”), nie jest brana. Bez eval i Function.
	function argsAt(text, i) {
		const args = [];
		const space = () => { while (/\s/.test(text[i] || '')) { i++; } };
		for (;;) {
			space();
			const end = jsonEnd(text, i);
			if (end < 0) { break; }
			let value;
			try { value = JSON.parse(text.slice(i, end)); } catch (e) { break; }
			let j = end;
			while (/\s/.test(text[j] || '')) { j++; }
			if (text[j] !== ',' && text[j] !== ')') { break; }
			args.push(value);
			if (text[j] === ')') { break; }
			i = j + 1;
		}
		return args.length ? args : null;
	}
	// Czy pozycja jest w komentarzu skryptu (// do końca linii albo /* … */) – przybliżenie wystarczające dla kodu gry.
	function inComment(text, at) {
		if (text.lastIndexOf('/*', at) > text.lastIndexOf('*/', at)) { return true; }
		const line = text.slice(text.lastIndexOf('\n', at) + 1, at);
		return /(^|[^:\\])\/\//.test(line);
	}
	// Dane wywołania marker(…) ze wszystkich skryptów: pomija komentarze i nazwy będące częścią innej nazwy.
	// Kilka różnych zestawów danych dla tego samego wywołania → nie wiadomo, który jest prawdziwy → bez kopii.
	function dataArgs(scripts, marker) {
		const found = [];
		scripts.forEach(text => {
			for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + 1)) {
				if (/[\w$]/.test(text[at - 1] || '') || inComment(text, at)) { continue; }
				const args = argsAt(text, at + marker.length);
				if (args) { found.push(args); }
			}
		});
		const unique = [...new Set(found.map(a => JSON.stringify(a)))];
		if (unique.length > 1) { throw Error(`niejednoznaczne dane ${marker.slice(0, -1)} – kopia zablokowana`); }
		return found[0] || null;
	}
	// Czyszczenie danych JSON: pole z tokenem po nazwie – cała wartość, dowolnego typu; tokeny w adresach w napisach.
	function cleanData(v) {
		if (typeof v === 'string') { return stripUrl(v); }
		if (Array.isArray(v)) { return v.map(cleanData); }
		if (v && typeof v === 'object') { return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) && x !== null ? 'X' : cleanData(x)])); }
		return v;
	}
	// JSON bezpieczny w treści <script>: „<” zakodowane, żeby napis „</script>” w danych nie zamknął skryptu.
	const scriptJson = v => JSON.stringify(v).replace(/</g, '\\u003c');

	// Kopia w nieaktywnym dokumencie (DOMParser): nic się w nim nie wykonuje. Parsowana jest tylko treść strony,
	// nie cała strona.
	function pageText(clock) {
		// Strona sprawdzana ponownie przy kliknięciu: gra mogła zmienić zakładkę lub grupę bez przeładowania.
		const page = pageInfo();
		if (!page.allowed || page.conflict) { throw Error('strona zmieniła się od otwarcia panelu albo jej dane są sprzeczne – odśwież stronę (F5)'); }
		const live = rootOf(document);
		const cell = /^T[DH]$/.test(live.tagName); // komórka tabeli poza tabelą zgubiłaby się przy wczytaniu
		const out = new DOMParser().parseFromString(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${NAME}</title></head><body>${cell ? `<table><tbody><tr>${live.outerHTML}</tr></tbody></table>` : live.outerHTML}</body></html>`, 'text/html');
		const root = rootOf(out);
		if (!root) { throw Error('brak treści strony'); }
		const body = out.body;
		const add = (tag, attrs, text) => { const el = out.createElement(tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); if (text !== undefined) { el.textContent = text; } return el; };

		PANELS.forEach(id => root.querySelectorAll(`[id="${id}"], [id^="${id}_"]`).forEach(el => el.remove()));
		out.querySelectorAll('style, link, meta, base, noscript, iframe, frame, object, embed, template, textarea, input[type="hidden"], input[name="h"], input[name="csrf"], input[name="hash"]').forEach(el => el.remove());
		out.querySelectorAll('script').forEach(el => {
			// Zostają tylko bloki danych JSON z treści strony – sprawdzone przez JSON.parse i oczyszczone.
			if (!el.src && /^application\/(?:ld\+)?json$/i.test(el.type || '')) {
				try {
					const data = cleanData(JSON.parse(el.textContent || ''));
					[...el.attributes].forEach(a => { if (!/^(?:type|id|data-[\w-]+)$/i.test(a.name)) { el.removeAttribute(a.name); } });
					el.textContent = scriptJson(data);
					return;
				} catch (e) { /* nie-JSON: usuwany niżej */ }
			}
			el.remove();
		});
		out.querySelectorAll('*').forEach(el => {
			[...el.attributes].forEach(attr => {
				if (/^on/i.test(attr.name) || SECRET_ATTR.test(attr.name) || /^\s*javascript:/i.test(attr.value)) { el.removeAttribute(attr.name); return; }
				let safe = stripUrl(attr.value);
				if (/^\s*[[{]/.test(attr.value)) { // atrybut z danymi JSON: czyszczony jak blok danych
					try { const data = JSON.parse(attr.value), clean = cleanData(data); if (JSON.stringify(clean) !== JSON.stringify(data)) { safe = JSON.stringify(clean); } } catch (e) { /* nie-JSON */ }
				}
				if (safe !== attr.value) { el.setAttribute(attr.name, safe); }
			});
		});
		const walker = out.createTreeWalker(out, NodeFilter.SHOW_COMMENT), comments = [];
		while (walker.nextNode()) { comments.push(walker.currentNode); }
		comments.forEach(c => c.remove());

		const counter = document.getElementById('incomings_amount');
		if (counter) { // licznik nadchodzących w tym samym układzie co w grze (planer sprawdza nim pustą listę)
			const header = add('div', { id: 'header_commands' }), box = add('div', { id: 'incomings_cell' });
			box.append(add('span', { id: 'incomings_amount' }, counter.textContent.replace(/\D/g, '')));
			header.append(box);
			body.prepend(header);
		}
		if (clock.time) { body.append(add('span', { id: 'serverTime' }, clock.time), add('span', { id: 'serverDate' }, clock.date)); }
		// Dane z wywołań, które planer czyta – tylko argumenty JSON, z dowolnego skryptu strony (tekst czytany, nie wykonywany).
		// Bloki danych JSON (application/json) nie są wykonywane, więc nie są przeszukiwane.
		const scripts = [...document.querySelectorAll('script:not([src])')].filter(el => !/json/i.test(el.type || '')).map(el => el.textContent || '');
		DATA_CALLS.forEach(marker => {
			const args = dataArgs(scripts, marker);
			if (args) { body.append(add('script', {}, `${marker}${args.map(a => scriptJson(cleanData(a))).join(', ')});`)); }
		});

		const info = {
			format: FORMAT, script: `${NAME} ${VERSION}`, domain: location.host, page: pagePath(page),
			at: Date.now(), loadedAt: clock.start, loadedFrom: clock.source, serverTime: clock.time, serverDate: clock.date, ageSec: clock.age,
			layout: document.getElementById('mobileContent') ? 'mobile' : 'desktop'
		};
		const html = out.documentElement.outerHTML.replace(/\n\s*\n+/g, '\n');
		// Druga linia: dane strony w formacie, który planer już rozpoznaje (jak w zapisanym kodzie strony).
		const text = `<!--${FORMAT} ${safeJson(info)}-->\n<!-- TribalWars.updateGameData(${safeJson(meta(page, clock))}); -->\n${html}`;
		// Ostatnia zapora: znana wartość tokenu w nierozpoznanym miejscu → bez kopii (treść nie jest zmieniana na ślepo).
		// Sprawdzane też po rozkodowaniu \uXXXX (token zapisany kodami znaków w danych JSON).
		const lower = text.toLowerCase(), decoded = lower.replace(/\\u([0-9a-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
		if (tokenValues().some(v => lower.includes(v.toLowerCase()) || decoded.includes(v.toLowerCase()))) { throw Error('w kopii został token sesji – kopia zablokowana'); }
		return text;
	}

	// Awaryjne kopiowanie przez ukryte pole tekstowe; pole zawsze usuwane, fokus i zaznaczenie przywracane.
	function copyFallback(text) {
		const active = document.activeElement, sel = document.getSelection(), ranges = [];
		for (let i = 0; sel && i < sel.rangeCount; i++) { ranges.push(sel.getRangeAt(i)); }
		const area = document.createElement('textarea');
		area.value = text;
		area.setAttribute('readonly', '');
		// szerokie pole poza ekranem: w polu 1 px przeglądarka łamie tekst co znak i duża kopia trwa za długo
		area.setAttribute('wrap', 'off');
		area.style.cssText = 'position:fixed;top:0;left:-9999px;width:2000px;height:100px;white-space:pre;overflow:hidden;opacity:0';
		document.body.appendChild(area);
		try {
			area.select();
			return document.execCommand('copy');
		} catch (e) {
			return false;
		} finally {
			area.remove();
			try { if (active && active.focus) { active.focus({ preventScroll: true }); } if (sel) { sel.removeAllRanges(); ranges.forEach(r => sel.addRange(r)); } } catch (e) { /* bez znaczenia */ }
		}
	}

	let busy = false;
	async function copyPage() {
		if (busy) { return; }
		busy = true;
		const button = panel.querySelector('button');
		if (button) { button.disabled = true; }
		try {
			let text;
			const clock = loadClock();
			try { text = pageText(clock); } catch (e) { notify(`${NAME}: nie udało się przygotować kopii (${e.message}).`, 'ErrorMessage'); return; }
			let copied = false;
			try { await navigator.clipboard.writeText(text); copied = true; } catch (e) { copied = copyFallback(text); }
			if (!copied) { notify(`${NAME}: przeglądarka nie pozwoliła skopiować danych.`, 'ErrorMessage'); return; }
			const warn = ageNote(clock);
			showWarn(warn);
			notify(`${NAME}: skopiowano (${Math.round(new Blob([text]).size / 1024)} kB). Wklej kopię tylko w zaufanym planerze plemienia.${warn ? ' ' + warn : ''}`, 'SuccessMessage');
		} finally {
			busy = false;
			if (button) { button.disabled = false; }
		}
	}

	const ready = page.allowed && !page.conflict;
	const paged = rootOf(document).querySelector('.paged-nav-item');
	// Podpowiedź, którą zakładkę otworzyć, gdy ekran jest obsługiwany, ale wybrany widok nie.
	const HINTS = { statue: 'Na Posągu wybierz przegląd wszystkich rycerzy.', ally: 'W plemieniu otwórz Planer podbojów (rezerwacje) albo Kontrakty.', flags: 'Przy flagach otwórz przegląd flag.',
		am_village: 'W Menedżerze konta otwórz kolejkę budowy albo szablony budowy.', overview_villages: 'W Przeglądzie wybierz Wojska, Rozkazy, Nadchodzące, Produkcję, Budynki albo Grupy.' };
	const note = !page.allowed
		? `Tej strony planer nie czyta, więc skrypt jej nie kopiuje. ${HINTS[page.screen] || 'Otwórz np. Przegląd → Wojska, Rozkazy, Nadchodzące, Produkcja, Grupy, Relikty albo raport.'}`
		: page.conflict ? 'Dane strony są sprzeczne (np. adres, zakładka i zaznaczona grupa wskazują różne widoki). Odśwież stronę (F5) i uruchom skrypt ponownie.'
			: paged ? 'Lista ma kilka podstron – wybierz „wszystkie” albo skopiuj każdą osobno.' : '';
	const panel = document.createElement('div');
	panel.id = NS;
	panel.style.cssText = 'background:#f4e4bc;border:1px solid #7d510f;border-radius:4px;margin-bottom:12px;padding:8px 10px;color:#3b2505;text-align:left';
	panel.innerHTML = `
		<div style="display:flex;justify-content:space-between"><b>${NAME} <small style="font-weight:normal">${VERSION}</small></b><a href="#" title="Zamknij" style="text-decoration:none">✕</a></div>
		<div style="margin:6px 0">Strona: <b></b><br><span></span></div>
		<div id="${NS}_warn" style="margin:0 0 6px;color:#a00000;display:none"></div>
		${ready ? '<button type="button" class="btn">Kopiuj</button>' : ''}
		<div style="margin-top:6px;font-size:11px">Kopia zawiera dane otwartego widoku gry, bez czatu, menu i skryptów strony. Skrypt usuwa rozpoznane tokeny sesji i blokuje kopiowanie, gdy wykryje pozostałe znane wartości. Panele innych skryptów mogą zostać w kopii. Skrypt niczego nie wysyła – wklej kopię tylko w zaufanym planerze plemienia.</div>`;
	panel.querySelectorAll('div')[1].querySelector('b').textContent = [page.screen, page.mode].filter(Boolean).join(' / ') || 'strona gry';
	panel.querySelectorAll('div')[1].querySelector('span').textContent = note;
	const showWarn = text => { const box = panel.querySelector(`#${NS}_warn`); box.textContent = text; box.style.display = text ? '' : 'none'; };
	if (ready) { showWarn(ageNote(loadClock())); panel.querySelector('button').addEventListener('click', copyPage); }
	panel.querySelector('a').addEventListener('click', e => { e.preventDefault(); panel.remove(); });
	rootOf(document).prepend(panel);
})();

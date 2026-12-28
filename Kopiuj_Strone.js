/*
 * Kopiuj Stronę v1.0.3
 * Autor: Mavionis
 *
 * Kopiuje do schowka treść otwartej strony gry, żeby gracz mógł ją sam wkleić do planera plemienia
 * zamiast zapisywać stronę przez Ctrl+S. Skrypt niczego nie analizuje – rozpoznawanie i liczenie robi planer.
 * Format kopii: nexus-page-v1 (czyta go planer TW Nexus).
 *
 * Czyta tylko stronę, która jest już otwarta: żadnych zapytań do serwera, żadnego wysyłania danych,
 * żadnych cookies i żadnego zapisu w przeglądarce. Strona gry pozostaje bez zmian (poza panelem skryptu).
 * Działa tylko na stronach, które planer czyta (lista PAGES) – np. nie na Poczcie ani na forum.
 *
 * Kopia zawiera wyłącznie:
 *  - treść strony (#content_value, w aplikacji #mobileContent) – bez czatu, menu, paska szybkiego dostępu,
 *    stopki i paneli innych skryptów,
 *  - licznik nadchodzących ataków oraz zegar serwera z chwili wczytania strony (teksty „dzisiaj/jutro” są z tej chwili;
 *    czas z Timing.initial_server_time i server_utc_diff, a nie z zegara na stronie, który gra przesuwa i potrafi zatrzymać),
 *  - wybrane pola game_data (świat, konto, ekran, czas strony) – bez tokenów,
 *  - dane inwentarza reliktów i rycerza (RelicSystem.Inventory.init, BuildingStatue.receiveKnightsData)
 *    oraz bloki danych JSON z treści strony.
 * Z kopii usuwa skrypty strony, style, ukryte pola, atrybuty zdarzeń, komentarze i tokeny sesji (h, csrf, hash):
 * najpierw według wzorców, potem każde wystąpienie znanej wartości tokenu (game_data, csrf_token, ukryte pola).
 * Jeśli token mimo to zostanie w kopii albo zamiana zmieniłaby dane strony (nick, świat, ID, rozkazy), skrypt
 * niczego nie kopiuje i pokazuje błąd.
 * Ograniczenie: panele skryptów spoza tego repozytorium, otwarte w treści strony, mogą zostać w kopii.
 */
(function () {
	'use strict';

	const NAME = 'Kopiuj Stronę';
	const VERSION = 'v1.0.3';
	const FORMAT = 'nexus-page-v1';
	const NS = 'KopiujStrone';
	const TOKEN = /([?&](?:amp;)?(?:h|csrf|hash)=)[^&"'\s<>#]*/gi;             // tokeny w linkach i formularzach
	const TOKEN_JS = /(["']?(?:csrf|csrf_token|hash)["']?\s*[:=]\s*)(["'])[^"']*\2/gi; // tokeny w danych skryptów
	const DATA_SCRIPTS = ['RelicSystem.Inventory.init(', 'BuildingStatue.receiveKnightsData('];
	// Panele skryptów Mavionis, które mogą być otwarte w treści strony (id panelu i jego elementów: <id>_…).
	const PANELS = [NS, 'KontrolaAtakow', 'LicznikFejkow', 'NumeratorWiosek', 'PlanerAtakow', 'PlanerMonet', 'RowneZbieractwo', 'Zbieracz_Surowcow', 'po-planner-v1'];
	// Strony, które planer czyta: ekran → dozwolone tryby (null = każdy tryb, '' = bez trybu).
	// Ustawienia → Udostępnianie rozkazów dojdą, gdy planer zacznie je czytać.
	const PAGES = {
		overview_villages: ['units', 'commands', 'incomings', 'prod', 'buildings', 'groups'],
		relic_system: null, flags: ['', 'overview'], snob: null, report: null,
		ally: ['reservations', 'contracts'], am_troops: null, am_village: ['', 'template'], am_warehouse: null,
		statue: ['overview']
	};

	const notify = (msg, type = 'InfoMessage') => { if (typeof UI !== 'undefined' && UI[type]) { UI[type](msg); } else { alert(msg); } };
	const rootOf = d => d.querySelector('#content_value') || d.querySelector('#mobileContent');

	if (typeof game_data === 'undefined' || !game_data.player || !rootOf(document)) {
		notify(`${NAME}: uruchom skrypt na stronie gry (np. Przegląd → Wojska, Rozkazy, Produkcja).`, 'ErrorMessage');
		return;
	}
	if (document.getElementById(NS)) { return; } // panel już otwarty (gra potrafi wykonać skrót dwa razy)

	const strip = s => String(s).replace(TOKEN, '$1X');
	// JSON w komentarzu HTML: „<”, „>” i „-” zakodowane, żeby nazwa gracza nie mogła zamknąć komentarza.
	const safeJson = v => JSON.stringify(v).replace(/[<>-]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
	const empty = v => v === undefined || v === null || v === '';
	const param = (href, key) => { try { return new URL(href, location.href).searchParams.get(key); } catch (e) { return null; } };

	// Ekran, tryb i grupa strony. game_data.mode bywa null, choć strona ma tryb (np. Rozkazy) – wtedy tryb z adresu,
	// a gdy go tam nie ma, z zaznaczonej zakładki przeglądu. Grupa: z adresu albo z zaznaczonej grupy na liście.
	function pageInfo() {
		const url = new URLSearchParams(location.search);
		const word = v => (typeof v === 'string' && /^[a-z_]+$/.test(v) ? v : '');
		const screen = word(game_data.screen) || word(url.get('screen'));
		let mode = word(game_data.mode), conflict = false;
		if (!mode) {
			const fromUrl = word(url.get('mode'));
			const tab = document.querySelector('#overview_menu td.selected a[href]');
			const fromTab = tab ? word(param(tab.getAttribute('href'), 'mode')) : '';
			mode = fromUrl || fromTab;
			conflict = !!(fromUrl && fromTab && fromUrl !== fromTab);
		}
		let group = empty(game_data.group_id) ? '' : String(game_data.group_id);
		if (!/^\d+$/.test(group)) {
			const chosen = rootOf(document).querySelector('strong.group-menu-item[data-group-id]');
			group = [url.get('group'), chosen && chosen.getAttribute('data-group-id')].find(v => /^\d+$/.test(v || '')) || '';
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
			...pick(g, ['world', 'market', 'locale', 'version', 'majorVersion', 'screen', 'mode', 'group_id', 'time_generated']),
			...(Array.isArray(g.units) ? { units: g.units.filter(u => typeof u === 'string') } : {}),
			player: pick(p, ['id', 'name', 'sitter', 'ally', 'points', 'villages']),
			village: pick(v, ['id', 'name', 'x', 'y', 'coord', 'display_name'])
		};
		if (page.screen) { out.screen = page.screen; }
		if (page.mode) { out.mode = page.mode; }
		if (clock.start) { out.time_generated = clock.start; } // czas wczytania – gra potrafi później podmienić time_generated
		if (page.group) { out.group_id = /^\d+$/.test(String(g.group_id)) ? g.group_id : page.group; }
		return out;
	}

	// Znane wartości tokenów tej sesji: game_data.csrf, csrf_token, confirmation_skipping_hash i ukryte pola h/csrf/hash.
	// Wartości z linków nie są zbierane: parametry h/csrf/hash w linkach czyści już wzorzec TOKEN, a link wstawiony
	// przez innego gracza (np. ?h=ID_ROZKAZU) nie może zamienić tej wartości w całej kopii.
	function tokenValues() {
		const main = [game_data.csrf, typeof csrf_token !== 'undefined' ? csrf_token : null, (game_data.player || {}).confirmation_skipping_hash]
			.filter(v => typeof v === 'string' && v.length >= 6);
		// Token z nietypowymi znakami mógłby trafić do kopii w zakodowanej postaci i ominąć sprawdzenie – wtedy bez kopii.
		if (main.some(v => !/^[\w-]+$/.test(v))) { throw Error('nietypowy token sesji – kopia zablokowana'); }
		const values = new Set(main);
		document.querySelectorAll('input[type="hidden"][name="h"], input[type="hidden"][name="csrf"], input[type="hidden"][name="hash"]').forEach(el => {
			if (/^[0-9a-f]{6,}$/i.test(el.value)) { values.add(el.value); }
		});
		return [...values];
	}

	// Czas wczytania strony: Timing.initial_server_time (gra ustawia go przy wczytaniu i nie zmienia), awaryjnie
	// game_data.time_generated. Zegar serwera = ten czas + server_utc_diff. Zegara na stronie skrypt nie używa:
	// gra przestawia datę tylko o 00:00:00, a uśpiona karta albo kliknięcie zatrzymuje zegar.
	function loadClock() {
		const age = Math.max(0, Math.round((Date.now() - performance.timeOrigin) / 1000));
		const timing = typeof Timing !== 'undefined' && Timing ? Number(Timing.initial_server_time) : NaN;
		const fromTiming = Number.isFinite(timing) && timing > 0;
		let start = fromTiming ? (timing < 1e11 ? timing * 1000 : timing) : Number(game_data.time_generated); // sekundy albo ms
		start = Number.isFinite(start) && start > 0 ? Math.round(start) : null;
		const diff = typeof server_utc_diff !== 'undefined' ? Number(server_utc_diff) : NaN;
		if (!start || !Number.isFinite(diff)) { return { age, start, source: null, time: null, date: null, dayChanged: false }; }
		const at = new Date(start + diff * 1000), now = new Date(start + diff * 1000 + age * 1000), two = n => String(n).padStart(2, '0');
		return {
			age, start, source: fromTiming ? 'Timing' : 'time_generated',
			time: `${at.getUTCHours()}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}`, // jak na stronie gry: 7:54:01
			date: `${two(at.getUTCDate())}/${two(at.getUTCMonth() + 1)}/${at.getUTCFullYear()}`,
			dayChanged: at.toISOString().slice(0, 10) !== now.toISOString().slice(0, 10)
		};
	}

	// Ostrzeżenie o czasie strony – w panelu i w komunikacie po kopiowaniu.
	function ageNote(clock) {
		if (!clock.time) { return 'Brak czasu wczytania strony – planer może nie odczytać godzin „dzisiaj/jutro”. Odśwież stronę (F5) i skopiuj ponownie.'; }
		if (clock.dayChanged || clock.age > 600) {
			return `Strona była wczytana ${Math.round(clock.age / 60)} min temu${clock.dayChanged ? ', przed zmianą dnia' : ''} – kopia ma dane z chwili wczytania. Jeśli potrzebujesz aktualnych, odśwież stronę (F5) i skopiuj ponownie.`;
		}
		return '';
	}

	function pageText(clock) {
		// Strona sprawdzana ponownie przy kliknięciu: gra mogła zmienić zakładkę lub grupę bez przeładowania.
		const page = pageInfo();
		if (!page.allowed || page.conflict) { throw Error('strona zmieniła się od otwarcia panelu – odśwież stronę (F5)'); }
		const full = new DOMParser().parseFromString(document.documentElement.outerHTML, 'text/html');
		const root = rootOf(full);
		if (!root) { throw Error('brak treści strony'); }
		PANELS.forEach(id => root.querySelectorAll(`[id="${id}"], [id^="${id}_"]`).forEach(el => el.remove()));
		// Dane reliktów i rycerza mogą stać poza treścią strony – tylko te skrypty są brane spoza niej.
		const outside = [...full.querySelectorAll('script')].filter(el => !root.contains(el) && !el.src && DATA_SCRIPTS.some(m => (el.textContent || '').includes(m)));

		const out = new DOMParser().parseFromString(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${NAME}</title></head><body></body></html>`, 'text/html');
		const body = out.body;
		const add = (tag, attrs, text) => { const el = out.createElement(tag); Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v)); if (text !== undefined) { el.textContent = text; } return el; };
		const counter = document.getElementById('incomings_amount');
		if (counter) { // licznik nadchodzących w tym samym układzie co w grze (planer sprawdza nim pustą listę)
			const cell = add('div', { id: 'incomings_cell' });
			cell.append(add('span', { id: 'incomings_amount' }, counter.textContent.replace(/\D/g, '')));
			const header = add('div', { id: 'header_commands' });
			header.append(cell);
			body.append(header);
		}
		const content = out.importNode(root, true);
		if (/^T[DH]$/.test(content.tagName)) { // komórka tabeli poza tabelą zgubiłaby się przy wczytaniu
			const row = add('tr', {});
			row.append(content);
			const table = add('table', {}), tbody = add('tbody', {});
			tbody.append(row);
			table.append(tbody);
			body.append(table);
		} else {
			body.append(content);
		}
		if (clock.time) { body.append(add('span', { id: 'serverTime' }, clock.time), add('span', { id: 'serverDate' }, clock.date)); }
		outside.forEach(el => body.append(out.importNode(el, true)));

		out.querySelectorAll('style, link, noscript, iframe, object, embed, input[type="hidden"], input[name="h"], input[name="csrf"], input[name="hash"]').forEach(el => el.remove());
		out.querySelectorAll('body script').forEach(el => {
			const text = el.textContent || '';
			const json = /^application\/(?:ld\+)?json$/i.test(el.type || '');
			if (!el.src && (json || DATA_SCRIPTS.some(m => text.includes(m)))) {
				[...el.attributes].forEach(a => { if (!/^(?:type|id|data-[\w-]+)$/i.test(a.name)) { el.removeAttribute(a.name); } });
				el.textContent = strip(text).replace(TOKEN_JS, '$1$2X$2');
			} else {
				el.remove();
			}
		});
		out.querySelectorAll('*').forEach(el => {
			[...el.attributes].forEach(attr => {
				if (/^on/i.test(attr.name) || /^javascript:/i.test(attr.value.trim())) { el.removeAttribute(attr.name); return; }
				const safe = strip(attr.value);
				if (safe !== attr.value) { el.setAttribute(attr.name, safe); }
			});
		});
		const walker = out.createTreeWalker(out, NodeFilter.SHOW_COMMENT), comments = [];
		while (walker.nextNode()) { comments.push(walker.currentNode); }
		comments.forEach(c => c.remove());

		const info = {
			format: FORMAT, script: `${NAME} ${VERSION}`, domain: location.host, page: strip(location.pathname + location.search),
			at: Date.now(), loadedAt: clock.start, loadedFrom: clock.source, serverTime: clock.time, serverDate: clock.date, ageSec: clock.age,
			layout: document.getElementById('mobileContent') ? 'mobile' : 'desktop'
		};
		const html = out.documentElement.outerHTML.replace(/\n\s*\n+/g, '\n');
		// Druga linia: dane strony w formacie, który planer już rozpoznaje (jak w zapisanym kodzie strony).
		const head = `<!--${FORMAT} ${safeJson(info)}-->\n<!-- TribalWars.updateGameData(${safeJson(meta(page, clock))}); -->\n`;
		let text = head + html;
		const commandIds = t => [...new Set([...t.matchAll(/data-command-id="([^"]*)"/g)].map(m => m[1]))].sort().join(',');
		const commandsBefore = commandIds(text);
		// Druga zapora: każde wystąpienie znanej wartości tokenu zamienione na X, potem sprawdzenie całej kopii.
		const tokens = tokenValues(), find = v => new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
		tokens.forEach(v => { text = text.replace(find(v), 'X'); });
		if (tokens.some(v => find(v).test(text))) { throw Error('w kopii został token sesji – kopia zablokowana'); }
		// Zamiana nie może zmienić danych strony (nick, świat, ID, adres) – wtedy wartość nie była tylko tokenem.
		if (!text.startsWith(head) || commandIds(text) !== commandsBefore) { throw Error('usuwanie tokenu zmieniłoby dane strony – kopia zablokowana'); }
		return text;
	}

	async function copyPage() {
		let text;
		const clock = loadClock();
		try { text = pageText(clock); } catch (e) { notify(`${NAME}: nie udało się przygotować kopii (${e.message}).`, 'ErrorMessage'); return; }
		try {
			await navigator.clipboard.writeText(text);
		} catch (e) {
			const area = document.createElement('textarea');
			area.value = text;
			area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
			document.body.appendChild(area);
			area.select();
			const copied = document.execCommand('copy');
			area.remove();
			if (!copied) { notify(`${NAME}: przeglądarka nie pozwoliła skopiować danych.`, 'ErrorMessage'); return; }
		}
		const warn = ageNote(clock);
		showWarn(warn);
		notify(`${NAME}: skopiowano (${Math.round(text.length / 1024)} kB). Wklej kopię w planerze plemienia.${warn ? ' ' + warn : ''}`, 'SuccessMessage');
	}

	const ready = page.allowed && !page.conflict;
	const paged = rootOf(document).querySelector('.paged-nav-item');
	const note = !page.allowed
		? 'Tej strony planer nie czyta, więc skrypt jej nie kopiuje. Otwórz np. Przegląd → Wojska, Rozkazy, Nadchodzące, Produkcja, Grupy, Relikty albo raport.'
		: page.conflict ? 'Adres strony i zaznaczona zakładka wskazują różne przeglądy. Odśwież stronę (F5) i uruchom skrypt ponownie.'
			: paged ? 'Lista ma kilka podstron – wybierz „wszystkie” albo skopiuj każdą osobno.' : '';
	const panel = document.createElement('div');
	panel.id = NS;
	panel.style.cssText = 'background:#f4e4bc;border:1px solid #7d510f;border-radius:4px;margin-bottom:12px;padding:8px 10px;color:#3b2505;text-align:left';
	panel.innerHTML = `
		<div style="display:flex;justify-content:space-between"><b>${NAME} <small style="font-weight:normal">${VERSION}</small></b><a href="#" title="Zamknij" style="text-decoration:none">✕</a></div>
		<div style="margin:6px 0">Strona: <b></b><br><span></span></div>
		<div id="${NS}_warn" style="margin:0 0 6px;color:#a00000;display:none"></div>
		${ready ? '<button type="button" class="btn">Kopiuj</button>' : ''}
		<div style="margin-top:6px;font-size:11px">Kopia zawiera tylko treść tej strony, bez czatu, menu, skryptów i tokenów sesji. Nic nie jest wysyłane. Wklej ją w planerze plemienia.</div>`;
	panel.querySelectorAll('div')[1].querySelector('b').textContent = [page.screen, page.mode].filter(Boolean).join(' / ') || 'strona gry';
	panel.querySelectorAll('div')[1].querySelector('span').textContent = note;
	const showWarn = text => { const box = panel.querySelector(`#${NS}_warn`); box.textContent = text; box.style.display = text ? '' : 'none'; };
	if (ready) { showWarn(ageNote(loadClock())); panel.querySelector('button').addEventListener('click', copyPage); }
	panel.querySelector('a').addEventListener('click', e => { e.preventDefault(); panel.remove(); });
	rootOf(document).prepend(panel);
})();

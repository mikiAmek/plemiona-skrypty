/*
 * Kopiuj Stronę v1.0.0
 * Autor: Mavionis
 *
 * Kopiuje do schowka treść otwartej strony gry, żeby gracz mógł ją sam wkleić do TW Nexus
 * (Dane → Wczytaj z gry → „Pełny kod źródłowy”) zamiast zapisywać stronę przez Ctrl+S.
 * Skrypt niczego nie analizuje – rozpoznawanie i liczenie robi TW Nexus.
 *
 * Czyta tylko stronę, która jest już otwarta: żadnych zapytań do serwera, żadnego wysyłania danych,
 * żadnych cookies i żadnego zapisu w przeglądarce. Strona gry pozostaje bez zmian (poza panelem skryptu).
 * Z kopii usuwa skrypty strony, style, ukryte pola, atrybuty zdarzeń i tokeny sesji (h, csrf, hash).
 * Zostają wyłącznie dane, których TW Nexus potrzebuje do rozpoznania strony:
 *  - wybrane pola game_data (świat, konto, ekran, czas strony) – bez tokenów,
 *  - dane inwentarza reliktów i rycerza (RelicSystem.Inventory.init, BuildingStatue.receiveKnightsData)
 *    oraz bloki danych JSON strony – z usuniętymi tokenami.
 */
(function () {
	'use strict';

	const NAME = 'Kopiuj Stronę';
	const VERSION = 'v1.0.0';
	const FORMAT = 'nexus-page-v1';
	const NS = 'KopiujStrone';
	const TOKEN = /([?&](?:amp;)?(?:h|csrf|hash)=)[^&"'\s<>#]*/gi;             // tokeny w linkach i formularzach
	const TOKEN_JS = /(["']?(?:csrf|csrf_token|hash)["']?\s*[:=]\s*)(["'])[^"']*\2/gi; // tokeny w danych skryptów
	const DATA_SCRIPTS = ['RelicSystem.Inventory.init(', 'BuildingStatue.receiveKnightsData('];

	const notify = (msg, type = 'InfoMessage') => { if (typeof UI !== 'undefined' && UI[type]) { UI[type](msg); } else { alert(msg); } };

	if (typeof game_data === 'undefined' || !game_data.player || !document.querySelector('#content_value')) {
		notify(`${NAME}: uruchom skrypt na stronie gry (np. Przegląd → Wojska, Rozkazy, Produkcja).`, 'ErrorMessage');
		return;
	}
	if (document.getElementById(NS)) { return; } // panel już otwarty (gra potrafi wykonać skrót dwa razy)

	const strip = s => String(s).replace(TOKEN, '$1X');
	// JSON w komentarzu HTML: „<”, „>” i „-” zakodowane, żeby nazwa gracza nie mogła zamknąć komentarza.
	const safeJson = v => JSON.stringify(v).replace(/[<>-]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

	// Tylko pola game_data, których TW Nexus używa do rozpoznania strony i konta – bez csrf i innych tokenów.
	function meta() {
		const g = game_data, p = g.player || {}, v = g.village || {};
		const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined && o[k] !== null && typeof o[k] !== 'object').map(k => [k, o[k]]));
		return {
			...pick(g, ['world', 'market', 'locale', 'version', 'majorVersion', 'screen', 'mode', 'group_id', 'time_generated']),
			...(Array.isArray(g.units) ? { units: g.units.filter(u => typeof u === 'string') } : {}),
			player: pick(p, ['id', 'name', 'sitter', 'ally', 'points', 'villages']),
			village: pick(v, ['id', 'name', 'x', 'y', 'coord', 'display_name'])
		};
	}

	// Kopia strony w nieaktywnym dokumencie (DOMParser): nic się w niej nie wykonuje i nic nie jest pobierane.
	function pageText() {
		const doc = new DOMParser().parseFromString(document.documentElement.outerHTML, 'text/html');
		doc.getElementById(NS)?.remove();
		doc.querySelectorAll('style, link, noscript, iframe, object, embed, input[type="hidden"], input[name="h"], input[name="csrf"]').forEach(el => el.remove());
		doc.querySelectorAll('script').forEach(el => {
			const text = el.textContent || '';
			const json = /^application\/(?:ld\+)?json$/i.test(el.type || '');
			if (!el.src && (json || DATA_SCRIPTS.some(m => text.includes(m)))) {
				[...el.attributes].forEach(a => { if (!/^(?:type|id|data-[\w-]+)$/i.test(a.name)) { el.removeAttribute(a.name); } });
				el.textContent = strip(text).replace(TOKEN_JS, '$1$2X$2');
			} else {
				el.remove();
			}
		});
		doc.querySelectorAll('*').forEach(el => {
			[...el.attributes].forEach(attr => {
				if (/^on/i.test(attr.name) || /^javascript:/i.test(attr.value.trim())) { el.removeAttribute(attr.name); return; }
				const safe = strip(attr.value);
				if (safe !== attr.value) { el.setAttribute(attr.name, safe); }
			});
		});
		const clock = id => { const el = document.getElementById(id); return el ? el.textContent.trim() : null; };
		const info = {
			format: FORMAT, script: `${NAME} ${VERSION}`, domain: location.host, page: strip(location.search),
			at: Date.now(), serverTime: clock('serverTime'), serverDate: clock('serverDate'),
			layout: document.getElementById('mobileContent') ? 'mobile' : 'desktop'
		};
		const html = doc.documentElement.outerHTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\n\s*\n+/g, '\n');
		// Druga linia: dane strony w formacie, który TW Nexus już rozpoznaje (jak w zapisanym kodzie strony).
		return `<!--${FORMAT} ${safeJson(info)}-->\n<!-- TribalWars.updateGameData(${safeJson(meta())}); -->\n${html}`;
	}

	async function copyPage() {
		let text;
		try { text = pageText(); } catch (e) { notify(`${NAME}: nie udało się przygotować kopii (${e.message}).`, 'ErrorMessage'); return; }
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
		notify(`${NAME}: skopiowano (${Math.round(text.length / 1024)} kB). Wklej w TW Nexus: Dane → Wczytaj z gry → Pełny kod źródłowy.`, 'SuccessMessage');
	}

	const screen = [game_data.screen, game_data.mode].filter(Boolean).join(' / ');
	const paged = document.querySelector('#content_value .paged-nav-item');
	const panel = document.createElement('div');
	panel.id = NS;
	panel.style.cssText = 'background:#f4e4bc;border:1px solid #7d510f;border-radius:4px;margin-bottom:12px;padding:8px 10px;color:#3b2505;text-align:left';
	panel.innerHTML = `
		<div style="display:flex;justify-content:space-between"><b>${NAME} <small style="font-weight:normal">${VERSION}</small></b><a href="#" title="Zamknij" style="text-decoration:none">✕</a></div>
		<div style="margin:6px 0">Strona: <b></b>${paged ? '<br>Lista ma kilka podstron – wybierz „wszystkie” albo skopiuj każdą osobno.' : ''}</div>
		<button type="button" class="btn">Kopiuj</button>
		<div style="margin-top:6px;font-size:11px">Kopia zawiera treść tej strony bez skryptów i tokenów sesji. Nic nie jest wysyłane. Wklej ją w TW Nexus: Dane → Wczytaj z gry → Pełny kod źródłowy.</div>`;
	panel.querySelectorAll('div')[1].querySelector('b').textContent = screen || 'strona gry';
	panel.querySelector('button').addEventListener('click', copyPage);
	panel.querySelector('a').addEventListener('click', e => { e.preventDefault(); panel.remove(); });
	document.querySelector('#content_value').prepend(panel);
})();

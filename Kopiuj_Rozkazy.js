/*
 * Kopiuj Rozkazy v1.0.0
 * Autor: Mavionis
 *
 * Kopiuje do schowka treść otwartej strony Przegląd → Rozkazy, żeby gracz mógł ją sam przekazać dalej (np. do planera plemienia).
 * Skrypt niczego nie analizuje. Z kopii usuwa skrypty strony, ukryte pola i tokeny sesji.
 *
 * Czyta tylko stronę, która jest już otwarta: żadnych zapytań do serwera, żadnego wysyłania danych,
 * żadnych cookies i żadnego zapisu w przeglądarce.
 */
(function () {
	'use strict';

	const NAME = 'Kopiuj Rozkazy';
	const VERSION = 'v1.0.0';
	const FORMAT = 'nexus-commands-page-v1';
	const NS = 'KopiujRozkazy';

	const notify = (msg, type = 'InfoMessage') => { if (typeof UI !== 'undefined' && UI[type]) { UI[type](msg); } else { alert(msg); } };

	if (typeof game_data === 'undefined' || game_data.screen !== 'overview_villages' || game_data.mode !== 'commands' || !document.querySelector('#content_value')) {
		notify(`${NAME}: otwórz Przegląd → Rozkazy i uruchom skrypt jeszcze raz.`, 'ErrorMessage');
		return;
	}
	if (document.getElementById(NS)) { return; } // panel już otwarty (gra potrafi wykonać skrót dwa razy)

	const content = document.querySelector('#content_value');
	const commandIds = () => new Set([...content.querySelectorAll('#commands_table [data-command-id]')].map(el => el.dataset.commandId));

	// Kopia otwartej strony; na samej stronie nic nie zmieniamy.
	function pageText() {
		// kopia w osobnym, nieaktywnym dokumencie: przeglądarka nie ładuje w niej ikon, więc nie ma żadnych zapytań
		const copy = document.implementation.createHTMLDocument('').importNode(content, true);
		copy.querySelectorAll(`#${NS}, script, style, input[type="hidden"]`).forEach(el => el.remove());
		copy.querySelectorAll('*').forEach(el => {
			[...el.attributes].forEach(attr => {
				if (/^on/i.test(attr.name)) { el.removeAttribute(attr.name); return; }
				const safe = attr.value.replace(/([?&](?:h|csrf|hash)=)[^&"]*/gi, '$1X'); // token sesji w linkach i formularzach
				if (safe !== attr.value) { el.setAttribute(attr.name, safe); }
			});
		});
		const clock = id => { const el = document.getElementById(id); return el ? el.textContent.trim() : null; };
		const info = {
			format: FORMAT, version: VERSION, domain: location.host, world: game_data.world,
			player: game_data.player.name, playerId: Number(game_data.player.id), sitting: Number(game_data.player.sitter) > 0,
			at: Date.now(), serverTime: clock('serverTime'), serverDate: clock('serverDate'), serverUtcDiff: Number(window.server_utc_diff) || 0,
			layout: document.getElementById('mobileContent') ? 'mobile' : 'desktop', page: location.search.replace(/([?&](?:h|csrf|hash)=)[^&]*/gi, '$1X'), commands: commandIds().size
		};
		// „<”, „>” i „-” zakodowane, żeby nazwa gracza nie mogła zamknąć komentarza
		const header = JSON.stringify(info).replace(/[<>-]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
		return `<!--${header}-->\n${copy.outerHTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\n\s*\n+/g, '\n')}`;
	}

	async function copyPage() {
		const text = pageText();
		try {
			await navigator.clipboard.writeText(text);
		} catch (e) {
			const area = document.createElement('textarea');
			area.value = text;
			document.body.appendChild(area);
			area.select();
			const copied = document.execCommand('copy');
			area.remove();
			if (!copied) { notify(`${NAME}: przeglądarka nie pozwoliła skopiować danych.`, 'ErrorMessage'); return; }
		}
		notify(`${NAME}: skopiowano, rozkazy: ${commandIds().size}.`, 'SuccessMessage');
	}

	const count = commandIds().size;
	const paged = content.querySelector('.paged-nav-item');
	const panel = document.createElement('div');
	panel.id = NS;
	panel.style.cssText = 'background:#f4e4bc;border:1px solid #7d510f;border-radius:4px;margin-bottom:12px;padding:8px 10px;color:#3b2505;text-align:left';
	panel.innerHTML = `
		<div style="display:flex;justify-content:space-between"><b>${NAME} <small style="font-weight:normal">${VERSION}</small></b><a href="#" title="Zamknij" style="text-decoration:none">✕</a></div>
		<div style="margin:6px 0">Rozkazy na tej stronie: <b>${count}</b>${paged ? '<br>Lista ma kilka podstron. Otwórz i skopiuj każdą osobno.' : ''}</div>
		<button type="button" class="btn">Kopiuj</button>
		<div style="margin-top:6px;font-size:11px">Kopia zawiera całą treść tej strony, bez tokenów sesji. Nic nie jest wysyłane.</div>`;
	panel.querySelector('button').addEventListener('click', copyPage);
	panel.querySelector('a').addEventListener('click', e => { e.preventDefault(); panel.remove(); });
	content.prepend(panel);
})();

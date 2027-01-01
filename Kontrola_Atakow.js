/*
 * Kontrola Ataków v1.3.6
 * Autor: Mavionis
 *
 * Dla lidera plemienia: zbiera ataki, które gracze sami udostępnili (Ustawienia > Dzielenie się komendami),
 * z listy podanych wiosek. Skrypt niczego nie ocenia – lider kopiuje dane przyciskiem i sprawdza je z planem u siebie.
 *
 * Uruchom na dowolnej stronie gry i wklej cele: współrzędne i ID wioski, np. 500|500;1234
 * Na stronie wioski panel sam wpisuje jej współrzędne i ID (z otwartej strony, bez zapytania).
 *
 * Jedno kliknięcie = jedna strona:
 *  - „Następny cel”   – wczytuje jedną stronę informacji o wiosce (screen=info_village),
 *  - „Wojska”         – wczytuje jedną stronę jednego rozkazu (screen=info_command).
 * Nic nie wczytuje się samo: bez kolejki, bez licznika czasu, bez odświeżania.
 *
 * Skrypt tylko czyta. Nie wysyła wojsk, nie klika przycisków gry, nie używa cookies, niczego nie zapisuje
 * w przeglądarce i łączy się tylko z serwerem gry. Dane znikają po zamknięciu strony.
 */
(function () {
	'use strict';

	const NAME = 'Kontrola Ataków';
	const VERSION = 'v1.3.6';
	const SCHEMA = 'nexus-attack-check-v1';
	const NS = 'KontrolaAtakow';

	const UNITS = ['spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult', 'knight', 'snob'];
	const SIZES = { large: 'duży', medium: 'średni', small: 'mały' };

	const SKIPPED_TYPES = ['support', 'return']; // rozkazy, które nie są atakami; nieznany typ oznacza niepełny odczyt
	const FILTERS = {
		all: { label: 'wszystkie', test: () => true },
		large: { label: 'duże', test: c => c.size === 'large' },
		noble: { label: 'grube', test: c => c.noble },
		todo: { label: 'bez wczytanych wojsk', test: c => c.details !== 'ok' }
	};

	// uncopied: cele wczytane od ostatniego „Kopiuj dane” – przed ich utratą ostrzegamy przy wyjściu ze strony
	const state = { targets: [], invalidLines: 0, busy: false, filter: 'all', uncopied: new Set(), confirmed: null };

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = (msg, type = 'InfoMessage') => {
		if (typeof UI !== 'undefined' && UI[type]) { UI[type](esc(msg)); } else { alert(msg); }
	};
	const pad = (n, len = 2) => String(n).padStart(len, '0');
	const clean = s => String(s).replace(/\s+/g, ' ').trim();
	const lastCoord = text => { const all = String(text).match(/\d{1,3}\|\d{1,3}/g); return all ? all[all.length - 1] : null; };
	const sitterParam = () => (Number(game_data.player.sitter) > 0 ? '&t=' + game_data.player.id : '');
	const gameUrl = (screen, params) => `/game.php?village=${game_data.village.id}${sitterParam()}&screen=${screen}${params}`;
	// Czas serwera trzymamy „zapisany jak UTC”, żeby strefa przeglądarki nie miała znaczenia.
	const serverOffset = () => (Number(window.server_utc_diff) || 0) * 1000;
	const formatTime = t => {
		const d = new Date(t);
		return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}:${pad(d.getUTCMilliseconds(), 3)}`;
	};

	async function getPage(url) {
		const html = await $.ajax({ url, dataType: 'text' }); // zawsze tekst – jQuery nie wykona odpowiedzi jako skryptu
		// DOMParser nie uruchamia skryptów i nie pobiera obrazków z wczytanej strony
		return new DOMParser().parseFromString(html, 'text/html');
	}

	// ---------- Lista celów ----------
	// „500|500;1234” albo współrzędne i link do wioski z „id=1234”
	function parseTargets(text) {
		const errors = [], byCoord = new Map(), byId = new Map();
		text.split('\n').forEach((line, i) => {
			if (!line.trim()) { return; }
			const coord = lastCoord(line);
			const rest = coord ? line.replace(coord, ' ') : '';
			const id = Number((rest.match(/[?&;]id=(\d+)/) || rest.match(/^[\s;,()]*(\d+)[\s;,]*$/) || [])[1]);
			if (!coord || !Number.isSafeInteger(id) || id < 1) { errors.push(`wiersz ${i + 1}: potrzebne są współrzędne i ID wioski, a jest „${clean(line)}”`); return; }
			const same = byCoord.get(coord);
			if (same && same.id === id) { return; }
			if (same || byId.has(id)) { errors.push(`wiersz ${i + 1}: ${coord};${id} nie zgadza się z wcześniejszym wierszem (inne ID albo inne współrzędne)`); return; }
			const target = { coord, id, commands: null, checkedAt: null, error: null, failures: 0, incomplete: false, listFound: false, cancelled: [] };
			byCoord.set(coord, target);
			byId.set(id, target);
		});
		return { targets: [...byCoord.values()], errors };
	}

	// ---------- Odczyt stron ----------
	// „…23:29:29:597” – milisekundy są w osobnym elemencie; świat może ich nie pokazywać
	function readArrival(row) {
		const timer = row.querySelector('[data-endtime]');
		const seconds = Number(timer && timer.dataset.endtime);
		if (!Number.isSafeInteger(seconds) || seconds < 1e9 || seconds >= 1e10) { return null; }
		const cell = timer.closest('td') && timer.closest('td').previousElementSibling; // komórka „Wejście” stoi przed odliczaniem
		const small = cell && cell.querySelector('.small');
		const ms = small && small.textContent.trim().match(/^:?(\d{3})$/);
		return { arrival: seconds * 1000 + (ms ? Number(ms[1]) : 0), msKnown: !!ms };
	}

	// Współrzędne tylko z pola informacji o wiosce (para „nazwa | wartość”: td – komputer, span – aplikacja).
	// Nie szukamy ich w całej stronie, bo gracz może tak nazwać rozkaz albo wpisać je w notatce.
	function villageCoord(root) {
		const isCoord = text => /^\d{1,3}\|\d{1,3}$/.test(text);
		const read = box => [...box.querySelectorAll('tr > td:nth-child(2):last-child, div > span:nth-child(2):last-child')].map(el => el.textContent.trim()).filter(isCoord);
		const blocks = [...root.querySelectorAll('#content_value table.vis, #content_value .mobileKeyValue')].filter(el => !el.closest('#commands_outgoings'));
		// blok informacji o wiosce ma w nagłówku ikonę wioski; współrzędne stoją w nim przed graczem i plemieniem
		const main = blocks.find(el => el.querySelector('th .icon.header.village, h3 .icon.header.village'));
		if (main) { return read(main)[0] || null; }
		// bez takiego nagłówka ufamy tylko jednoznacznej wartości
		const found = [...new Set(blocks.flatMap(read))];
		return found.length === 1 ? found[0] : null;
	}

	// Zegar gry stoi za całą treścią, więc jego obecność znaczy, że strona doszła w całości (DOMParser sam domyka urwane znaczniki).
	const isComplete = doc => !!doc.querySelector('#serverTime');

	function readCommands(doc, target) {
		const info = doc.querySelector('#content_value');
		// Współrzędne i ID potwierdzają wioskę, a isComplete – że strona doszła w całości.
		// Bez tego strona błędu albo urwana odpowiedź wyglądałaby jak „brak ataków”.
		const isTarget = info && isComplete(doc)
			&& villageCoord(doc) === target.coord
			&& [...info.querySelectorAll('script')].some(el => new RegExp(`VillageInfo\\.village_id\\s*=\\s*${target.id}\\b`).test(el.textContent));
		if (!isTarget) { throw `gra nie pokazała pełnej strony wioski ${target.coord}. Sprawdź ID i spróbuj ponownie.`; }
		const box = info.querySelector('#commands_outgoings');
		if (!box) { return { commands: [], cancelled: [], incomplete: false, listFound: false }; }
		if (Number(box.dataset.village) !== target.id || box.dataset.type !== 'towards_village') { throw `lista rozkazów nie należy do wioski ${target.coord}.`; }
		const rows = [...box.querySelectorAll('.command-row')];
		const commands = new Map();
		const cancelled = new Map(); // wycofane: wojska wracają, gra pokazuje je na liście aż do powrotu
		let unreadable = 0;
		rows.forEach(row => {
			const icon = row.querySelector('[data-command-id]');
			const type = icon && icon.dataset.commandType;
			if (SKIPPED_TYPES.includes(type)) { return; }
			const id = Number(icon && icon.dataset.commandId);
			if (type === 'cancel' && Number.isSafeInteger(id) && id > 0) {
				cancelled.set(id, { id, label: clean((row.querySelector('.quickedit-label') || row).textContent) });
				return;
			}
			const time = readArrival(row);
			if (type !== 'attack' || !Number.isSafeInteger(id) || id < 1 || !time) { unreadable++; return; }
			if (commands.has(id)) { if (commands.get(id).arrival !== time.arrival) { unreadable++; } return; }
			const images = [...row.querySelectorAll('.icon-container img, [data-command-id] img')].map(img => img.getAttribute('src') || '');
			const hasIcon = name => images.some(src => src.includes(`/command/${name}.`) || src.includes(`/command/${name}@`));   // także „snob@2x.webp” w aplikacji
			const size = images.map(src => (src.match(/attack_(small|medium|large)\b/) || [])[1]).find(Boolean) || null;
			const label = clean((row.querySelector('.quickedit-label') || row).textContent);
			// link ma „type=other” także przy własnych rozkazach; własny ma ikonkę zmiany nazwy i nie ma ikony plemiennej
			const own = !!row.querySelector('.rename-icon') && !row.querySelector('.commandicon-ally');
			const link = row.querySelector('a[href*="info_command"]');
			const linkType = ((link && link.getAttribute('href').match(/[?&]type=(own|other)\b/)) || [])[1] || 'other';
			const icons = { noble: hasIcon('snob'), spy: hasIcon('spy'), knight: hasIcon('knight') };
			commands.set(id, {
				id, own, label, size, ...icons, icons, conflict: false,
				arrival: time.arrival, msKnown: time.msKnown,
				player: own ? game_data.player.name : null, origin: null, originId: null, units: null, catapultTarget: null,
				details: 'none', detailsAt: null, linkType
			});
		});
		// ten sam rozkaz jako atak i jako wycofany to sprzeczność: nie zgadujemy, tylko oznaczamy listę jako niepełną
		unreadable += [...cancelled.keys()].filter(id => commands.has(id)).length;
		// data-commands to liczba wszystkich rozkazów na liście, także powrotów i wsparcia
		const complete = box.dataset.commands === String(rows.length);
		return { commands: [...commands.values()], cancelled: [...cancelled.values()], incomplete: unreadable > 0 || !complete, listFound: true };
	}

	// Dokładna liczba z „Wojska” jest pewniejsza niż ikona. Różnicę między nimi oznaczamy, zamiast ukrywać.
	function reconcile(c) {
		c.conflict = false;
		[['noble', 'snob'], ['spy', 'spy'], ['knight', 'knight']].forEach(([flag, unit]) => {
			const count = c.units ? c.units[unit] : null;
			c[flag] = Number.isInteger(count) ? count > 0 : c.icons[flag];
			if (c[flag] !== c.icons[flag]) { c.conflict = true; }
		});
		return c;
	}

	// Zwraca tylko to, co udało się odczytać; rozkaz zmieniamy dopiero po odczycie całej strony.
	function readDetails(doc, command, target) {
		if (!isComplete(doc)) { throw 'strona rozkazu nie doszła w całości. Kliknij „Wojska” jeszcze raz.'; }
		const title = doc.querySelector('#content_value #quickedit-rename');
		const table = title && title.closest('table');
		const anchors = table ? table.querySelectorAll('.village_anchor') : [];
		if (!title || title.dataset.id !== String(command.id) || anchors.length < 2) { throw 'gra nie pokazała tego rozkazu. Mógł już dojść, zostać wycofany albo nie jest udostępniony.'; }
		const targetCoord = lastCoord(anchors[1].textContent);
		if (Number(anchors[1].dataset.id) !== target.id || (targetCoord && targetCoord !== target.coord)) { throw `ten rozkaz nie idzie na ${target.coord}. Wczytaj cel ponownie.`; }

		// tylko nadawca: link gracza z tym samym ID, co wioska źródłowa (niżej jest też właściciel celu)
		const sender = [...table.querySelectorAll('a[href*="info_player"]')].find(a => new RegExp(`[?&]id=${Number(anchors[0].dataset.player)}\\b`).test(a.getAttribute('href')));
		const result = { origin: lastCoord(anchors[0].textContent), originId: Number(anchors[0].dataset.id) || null, units: null, catapultTarget: null, details: 'hidden', detailsAt: Date.now() };
		if (sender) { result.player = clean(sender.textContent); }

		// komputer: wszystkie jednostki z liczbą w data-unit-count; aplikacja: tylko wysłane, liczba w treści pola
		const cells = [...doc.querySelectorAll('#content_value td[class*="unit-item-"]')];
		if (cells.length) {
			const sentOnly = !cells.some(td => td.dataset.unitCount !== undefined);
			const worldUnits = (game_data.units || []).filter(name => name !== 'militia');
			// każda ikona jednostki w tabeli musi mieć swoją liczbę
			const pictured = [...cells[0].closest('table').querySelectorAll('img[src*="/unit/unit_"]')].map(img => img.getAttribute('src').match(/unit_([a-z]+)/)[1]);
			const listed = cells.map(td => td.className.match(/unit-item-(\w+)/)[1]);
			const paired = [...pictured].sort().join() === [...listed].sort().join() && new Set(listed).size === listed.length;
			// ikony z listy ataków, zawsze w pierwotnej postaci (reconcile zmienia tylko flagi, nie command.icons)
			const announced = [['noble', 'snob'], ['spy', 'spy'], ['knight', 'knight']].filter(([flag]) => command.icons[flag]).map(([, unit]) => unit);
			result.units = {};
			// aplikacja pomija jednostki, których nie wysłano – stąd 0
			if (sentOnly) { worldUnits.forEach(name => { result.units[name] = 0; }); }
			// zapowiedziana ikoną, ale bez liczby = nieznana, nie 0
			[...pictured, ...announced].forEach(name => { result.units[name] = null; });
			cells.forEach((td, i) => {
				const count = td.dataset.unitCount !== undefined ? td.dataset.unitCount : td.textContent.trim();
				// dopuszczamy tylko pełne liczby, też z separatorem tysięcy; skrót typu „1K” zostaje nieznany
				result.units[listed[i]] = /^(\d+|\d{1,3}([.,\s]\d{3})+)$/.test(count) ? Number(count.replace(/\D/g, '')) : null;
			});
			const counts = Object.values(result.units);
			const complete = paired && 'snob' in result.units && worldUnits.every(name => name in result.units)
				&& counts.every(Number.isInteger) && counts.some(n => n > 0)
				&& announced.every(name => result.units[name] > 0);
			result.details = complete ? 'ok' : 'partial';
			// gdy atak ma katapulty, gra dodaje pod wioską docelową trzeci wiersz z ich celem (nazwa w języku gry)
			const targetRow = anchors[1].closest('tr');
			const heading = targetRow.previousElementSibling && targetRow.previousElementSibling.querySelector('td[rowspan]');
			const extraRow = result.units.catapult > 0 && heading && heading.rowSpan === 3 ? targetRow.nextElementSibling : null;
			// dokładnie „nazwa pola | budynek”, bez odnośników – inny układ zostawiamy jako nieznany
			if (extraRow && extraRow.children.length === 2 && !extraRow.querySelector('a')) { result.catapultTarget = clean(extraRow.lastElementChild.textContent) || null; }
		} else if (command.own || doc.querySelector('#content_value img[src*="/unit/unit_"]')) {
			// własne wojska gra zawsze pokazuje, a ikony jednostek bez liczb to nieznany układ strony – nie nazywamy tego ukryciem wojsk
			result.details = 'partial';
		}
		return result;
	}

	// ---------- Panel ----------
	const checked = () => state.targets.filter(t => t.commands);
	// cel z błędem trafia na koniec kolejki, żeby niedostępna wioska nie zatrzymała całej listy
	const nextTarget = () => state.targets.filter(t => !t.commands).sort((a, b) => a.failures - b.failures)[0];
	const icon = (path, title) => `<img src="${esc(window.image_base || '/graphic/')}${path}.webp" alt="${esc(title)}" title="${esc(title)}">`;

	const CSS = `
		#${NS}{background:#f4e4bc;border:1px solid #7d510f;border-radius:4px;margin-bottom:12px;color:#3b2505;text-align:left}
		#${NS} .ka-head{display:flex;align-items:center;gap:8px;padding:6px 10px;background:#c1a264;border-bottom:1px solid #7d510f;font-weight:bold;font-size:13px}
		#${NS} .ka-head small{font-weight:normal;flex:1}
		#${NS} .ka-head a{text-decoration:none;font-size:15px;line-height:1}
		#${NS} .ka-body{padding:8px 10px}
		#${NS} textarea{box-sizing:border-box;width:100%;margin:4px 0;font-family:monospace}
		#${NS} .ka-bar{position:sticky;top:0;z-index:5;background:#f4e4bc;padding:6px 0;border-bottom:1px solid #d8bf88}
		#${NS} .ka-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
		#${NS} .ka-next{min-width:210px}
		#${NS} .ka-progress{height:6px;margin:6px 0 4px;background:#e0cb97;border-radius:3px;overflow:hidden}
		#${NS} .ka-progress div{height:100%;width:0;background:#5b8c2a}
		#${NS} .ka-muted{color:#6b5530;font-size:11px}
		#${NS} .ka-error{color:#a30000}
		#${NS} .ka-target{margin-top:8px;border:1px solid #c9ac6b;border-radius:3px;background:#fff5da}
		#${NS} .ka-title{display:flex;align-items:center;gap:8px;padding:3px 8px;background:#e3cd96}
		#${NS} .ka-title .ka-muted{flex:1}
		#${NS} .ka-target table{width:100%;border-collapse:collapse;table-layout:fixed}
		#${NS} .ka-target td{padding:3px 8px;border-top:1px solid #ecdcb0;vertical-align:middle}
		#${NS} .ka-kind{width:125px;white-space:nowrap}
		#${NS} .ka-who{width:26%;overflow-wrap:anywhere}
		#${NS} .ka-time{width:125px;white-space:nowrap}
		#${NS} .ka-large .ka-kind{font-weight:bold}
		#${NS} .ka-units{display:flex;flex-wrap:wrap;gap:2px 10px}
		#${NS} .ka-units span{white-space:nowrap}
		#${NS} img{vertical-align:middle}
		@media (max-width:600px){
			#${NS} .ka-next{flex:1 1 100%;padding:10px}
			#${NS} .ka-target table,#${NS} .ka-target tbody{display:block}
			#${NS} .ka-target tr{display:flex;flex-wrap:wrap;gap:2px 10px;padding:6px 8px;border-top:1px solid #ecdcb0}
			#${NS} .ka-target td{padding:0;border:0;background:none;width:auto}
			#${NS} .ka-target .ka-kind{flex:1}
			#${NS} .ka-target .ka-who,#${NS} .ka-target .ka-troops{flex:1 1 100%}
			#${NS} .ka-details{display:inline-block;padding:4px 0}
		}`;

	function kindHtml(c) {
		const size = c.size ? `${icon('command/attack_' + c.size, SIZES[c.size] + ' atak')} ${SIZES[c.size]}` : '?';
		return [size, c.noble && icon('command/snob', 'gruby'), c.spy && icon('command/spy', 'zwiadowcy'), c.knight && icon('command/knight', 'rycerz')].filter(Boolean).join(' ');
	}

	function unitsHtml(c) {
		const units = c.units ? UNITS.filter(u => c.units[u] > 0).map(u => `<span>${icon('unit/unit_' + u, u)} ${c.units[u]}</span>`).join('') : '';
		const target = c.catapultTarget ? `<span>cel katapult: <b>${esc(c.catapultTarget)}</b></span>` : '';
		const info = { partial: 'niepełne dane', hidden: 'gra nie pokazuje wojsk', error: 'nie udało się wczytać' }[c.details];
		const link = c.details === 'ok' ? '' : `<a href="#" class="ka-details" data-id="${c.id}">Wojska</a>`;
		return `<div class="ka-units">${units}${target}${link}${info ? `<span class="ka-muted">${info}</span>` : ''}${c.conflict ? '<span class="ka-error">skład nie zgadza się z ikonami</span>' : ''}</div>`;
	}

	function formatArrival(c) {
		const [day, time] = formatTime(c.arrival + serverOffset()).split(' ');
		return `<span class="ka-muted">${day}</span> ${time.slice(0, 8)}<span class="ka-muted">${c.msKnown ? time.slice(8) : ''}</span>`;
	}

	const rowHtml = c => `<tr class="${c.size === 'large' ? 'ka-large' : ''}">
			<td class="ka-kind">${kindHtml(c)}</td>
			<td class="ka-who">${esc(c.origin ? `${c.player || '?'} (${c.origin})` : c.own ? `${c.player}: ${c.label}` : c.label)}</td>
			<td class="ka-time">${formatArrival(c)}</td>
			<td class="ka-troops">${unitsHtml(c)}</td>
		</tr>`;

	function targetHtml(t) {
		const list = t.commands.filter(FILTERS[state.filter].test);
		if (!list.length && state.filter !== 'all') { return ''; }
		const info = [`ataki: ${t.listFound ? t.commands.length : '?'}`, ...(t.cancelled.length ? [`wycofane: ${t.cancelled.length}`] : []), `stan z ${formatTime(t.checkedAt + serverOffset()).slice(6, 14)}`].join(' · ');
		return `<div class="ka-target" data-coord="${t.coord}">
			<div class="ka-title"><b>${t.coord}</b><span class="ka-muted">${info}</span><a href="#" class="ka-recheck">Wczytaj ponownie</a></div>
			${t.incomplete ? '<div class="ka-error" style="padding:3px 8px">Nie udało się odczytać wszystkich rozkazów – może ich być więcej.</div>' : ''}
			${list.length ? `<table>${list.map(rowHtml).join('')}</table>` : `<div class="ka-muted" style="padding:3px 8px">Nie widać ataków${t.listFound ? '' : ' (gra nie pokazała listy rozkazów)'}.</div>`}
		</div>`;
	}

	// Po jednym kliknięciu odświeżamy tylko zmieniony cel – przy 300 celach przerysowanie wszystkiego spowalnia panel.
	function renderTarget(t, isNew) {
		const html = t.commands ? targetHtml(t) : '';
		if (isNew) { $(`#${NS}_list_done`).prepend(html); } else { $(`#${NS} .ka-target[data-coord="${t.coord}"]`).replaceWith(html); }
	}

	const renderAll = () => $(`#${NS}_list_done`).html(checked().sort((a, b) => b.loadedNo - a.loadedNo).map(targetHtml).join(''));

	function renderStatus() {
		const done = checked(), next = nextTarget(), all = state.targets.length;
		const commands = done.flatMap(t => t.commands);
		const failed = state.targets.filter(t => t.error);
		const partial = done.filter(t => t.incomplete);
		$(`#${NS}_next`).prop('disabled', state.busy || !next).text(state.busy ? 'Wczytuję…' : next ? `Następny cel: ${next.coord}` : 'Wszystkie cele wczytane');
		$(`#${NS}_load`).prop('disabled', state.busy);
		$(`#${NS}_copy`).prop('disabled', state.busy || !done.length).text(state.uncopied.size ? `Kopiuj dane (nowe: ${state.uncopied.size})` : 'Kopiuj dane');
		$(`#${NS}_run`).toggle(all > 0);
		$(`#${NS} .ka-progress div`).css('width', all ? `${100 * done.length / all}%` : 0);
		$(`#${NS}_summary`).html(`Cele: <b>${done.length}/${all}</b> · ataki: <b>${commands.length}</b> · duże: <b>${commands.filter(FILTERS.large.test).length}</b> · grube: <b>${commands.filter(FILTERS.noble.test).length}</b>`);
		$(`#${NS}_failed`).html(failed.map(t => `<div>${esc(t.coord)}: ${esc(t.error)}</div>`).join('') + (partial.length ? `<div>Niepełna lista rozkazów: ${partial.map(t => t.coord).join(', ')}</div>` : '') + (state.invalidLines ? `<div>Pominięte błędne wiersze z listy celów: ${state.invalidLines}</div>` : ''));
	}

	// Na stronie wioski (info_village) jej współrzędne i ID są już widoczne – nie trzeba ich przepisywać
	function currentVillage() {
		const id = new URLSearchParams(location.search).get('id');
		if (game_data.screen !== 'info_village' || !/^\d+$/.test(id || '')) { return ''; }
		const coord = villageCoord(document);
		return coord ? `${coord};${id}` : '';
	}

	function render() {
		const start = currentVillage();
		if (!$(`#${NS}_css`).length) { $('head').append(`<style id="${NS}_css">${CSS}</style>`); }
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}">
				<div class="ka-head">${NAME} <small>${VERSION}</small><a href="#" id="${NS}_close" title="Zamknij">✕</a></div>
				<div class="ka-body">
					<details id="${NS}_targets" open>
						<summary style="cursor:pointer"><b>Cele</b> <span class="ka-muted">jeden w wierszu: współrzędne;ID wioski</span></summary>
						<textarea id="${NS}_list" rows="4" placeholder="500|500;1234&#10;501|500;1235">${esc(start)}</textarea>
						<button type="button" class="btn" id="${NS}_load">Ustaw cele</button>
						<div id="${NS}_errors" class="ka-error"></div>
					</details>
					<div id="${NS}_run" style="display:none">
						<div class="ka-bar">
							<div class="ka-row">
								<button type="button" class="btn ka-next" id="${NS}_next"></button>
								<button type="button" class="btn" id="${NS}_copy"></button>
								<label style="margin:0">Pokaż: <select id="${NS}_filter">${Object.keys(FILTERS).map(k => `<option value="${k}">${FILTERS[k].label}</option>`).join('')}</select></label>
							</div>
							<div class="ka-progress"><div></div></div>
							<div id="${NS}_summary" class="ka-muted"></div>
							<div id="${NS}_failed" class="ka-error"></div>
						</div>
						<div id="${NS}_list_done"></div>
					</div>
				</div>
			</div>`);

		// zgoda na utratę danych dotyczy tylko listy, przy której padło ostrzeżenie
		$(`#${NS}_list`).on('input', () => { state.confirmed = null; });
		$(`#${NS}_load`).on('click', () => run(loadTargets));
		$(`#${NS}_next`).on('click', () => run(() => checkTarget(nextTarget())));
		$(`#${NS}_copy`).on('click', () => run(copyData));
		$(`#${NS}_filter`).on('change', e => { state.filter = e.target.value; renderAll(); });
		$(`#${NS}_close`).on('click', e => {
			e.preventDefault();
			if (state.busy) { return; }
			if (state.uncopied.size && !confirmTwice('close')) {
				notify(`${NAME}: nie skopiowano danych z ${state.uncopied.size} celów. Kliknij ✕ jeszcze raz, żeby zamknąć mimo to.`, 'ErrorMessage');
				return;
			}
			$(window).off('beforeunload.' + NS);
			$('#' + NS).remove();
		});
		$('#' + NS).on('click', '.ka-details', e => { e.preventDefault(); const id = Number($(e.currentTarget).attr('data-id')); run(() => loadDetails(id)); });
		$('#' + NS).on('click', '.ka-recheck', e => { e.preventDefault(); const coord = $(e.currentTarget).closest('.ka-target').attr('data-coord'); run(() => checkTarget(state.targets.find(t => t.coord === coord))); });
		$(window).on('beforeunload.' + NS, e => { if (state.uncopied.size) { e.preventDefault(); return 'Nieskopiowane dane przepadną.'; } });
	}

	// ---------- Czynności (każda po jednym kliknięciu) ----------
	// Czynność, która skasuje nieskopiowane dane, wymaga dwóch kliknięć pod rząd. Każda inna czynność cofa zgodę.
	function confirmTwice(what) {
		const agreed = state.confirmed === what;
		state.confirmed = agreed ? null : what;
		return agreed;
	}

	async function run(action) {
		if (state.busy) { return; }
		if (action !== loadTargets) { state.confirmed = null; }
		state.busy = true;
		try {
			renderStatus();
			await action();
		} catch (ex) {
			fail(ex);
		} finally {
			state.busy = false;
			renderStatus();
		}
	}

	function errorText(ex) {
		if (typeof ex === 'string') { return ex; }
		if (ex && ex.status !== undefined) { return `serwer gry nie odpowiedział (kod ${ex.status}).`; }
		return 'błąd – ' + (ex && ex.message ? ex.message : ex);
	}

	function fail(ex) {
		notify(`${NAME}: ${errorText(ex)}`, 'ErrorMessage');
		console.error(NAME, errorText(ex)); // bez całego obiektu: zawiera pobraną stronę z tokenem sesji
	}

	async function loadTargets() {
		const text = $(`#${NS}_list`).val();
		const { targets, errors } = parseTargets(text);
		$(`#${NS}_errors`).html(errors.map(e => `<div>${esc(e)}</div>`).join(''));
		if (!targets.length) { throw 'brak poprawnych celów – dotychczasowa lista zostaje.'; }
		// cele wczytane wcześniej zachowują swoje dane
		const old = new Map(state.targets.map(t => [`${t.coord};${t.id}`, t]));
		const merged = targets.map(t => old.get(`${t.coord};${t.id}`) || t);
		const lost = [...state.uncopied].filter(t => !merged.includes(t));
		if (lost.length && !confirmTwice('list:' + text)) { throw `nowa lista usunie nieskopiowane dane z ${lost.length} celów. Skopiuj je albo kliknij „Ustaw cele” jeszcze raz.`; }
		state.confirmed = null;
		state.targets = merged;
		state.invalidLines = errors.length;
		lost.forEach(t => state.uncopied.delete(t));
		if (targets.length && !errors.length) { $(`#${NS}_targets`).prop('open', false); }
		renderAll();
		state.invalidLines = errors.length;
		$(`#${NS}_errors`).html(errors.map(e => `<div>${esc(e)}</div>`).join(''));
	}

	async function checkTarget(t) {
		if (!t) { return; }
		const isNew = !t.commands;
		try {
			const result = readCommands(await getPage(gameUrl('info_village', '&id=' + t.id)), t);
			// po ponownym sprawdzeniu zostawiamy wojska wczytane wcześniej
			const known = new Map((t.commands || []).filter(c => c.details === 'ok').map(c => [c.id, c]));
			t.commands = result.commands.map(c => {
				const k = known.get(c.id);
				return k ? reconcile({ ...c, player: k.player, origin: k.origin, originId: k.originId, units: k.units, catapultTarget: k.catapultTarget, details: k.details, detailsAt: k.detailsAt }) : c;
			});
			t.error = null; // dopiero teraz: do końca wczytywania stare dane mają zostać oznaczone jako nieaktualne
			t.failures = 0;
			t.incomplete = result.incomplete;
			t.listFound = result.listFound;
			t.cancelled = result.cancelled;
			t.checkedAt = Date.now();
			if (isNew) { t.loadedNo = checked().length; }
			state.uncopied.add(t);
			renderTarget(t, isNew);
		} catch (ex) {
			t.error = errorText(ex);
			t.failures++;
			throw ex;
		}
	}

	async function loadDetails(id) {
		const t = state.targets.find(x => x.commands && x.commands.some(c => c.id === id));
		if (!t) { return; }
		const c = t.commands.find(x => x.id === id);
		try {
			const doc = await getPage(gameUrl('info_command', `&id=${c.id}&type=${c.linkType}`));
			reconcile(Object.assign(c, readDetails(doc, c, t)));
		} catch (ex) {
			if (c.details !== 'ok') { c.details = 'error'; }
			renderTarget(t);
			throw ex;
		}
		state.uncopied.add(t);
		renderTarget(t);
	}

	// Dane do sprawdzenia poza grą. Czasy w ms UTC. „unchecked” = cele niewczytane, żeby nie wziąć ich za cele bez ataków.
	function exportData() {
		return {
			schema: SCHEMA, version: VERSION, domain: location.hostname, world: game_data.world, by: game_data.player.name,
			sitting: Number(game_data.player.sitter) > 0, at: Date.now(), invalidLines: state.invalidLines,
			targets: checked().map(t => ({
				coord: t.coord, id: t.id, checkedAt: t.checkedAt, incomplete: t.incomplete, listFound: t.listFound, stale: !!t.error, cancelled: t.cancelled,
				commands: t.commands.map(({ linkType, icons, ...c }) => c)
			})),
			unchecked: state.targets.filter(t => !t.commands).map(t => t.coord)
		};
	}

	async function copyData() {
		const text = JSON.stringify(exportData());
		try {
			await navigator.clipboard.writeText(text);
		} catch (e) {
			const area = $('<textarea>').val(text).appendTo('body').trigger('select');
			const copied = document.execCommand('copy');
			area.remove();
			if (!copied) { throw 'przeglądarka nie pozwoliła skopiować danych.'; }
		}
		state.uncopied.clear();
		notify(`${NAME}: skopiowano dane, cele: ${checked().length}/${state.targets.length}.`, 'SuccessMessage');
	}

	// ---------- Start ----------
	if (Date.now() - (window[NS + '_lastRun'] || 0) < 500) { return; } // gra potrafi wykonać skrót dwa razy naraz
	window[NS + '_lastRun'] = Date.now();
	if (typeof game_data === 'undefined' || !$('#content_value, #mobileContent').length) { notify(`${NAME}: uruchom skrypt w grze.`, 'ErrorMessage'); return; }
	if ($('#' + NS).length) { return; } // panel już otwarty – nie kasujemy wyników
	render();
})();

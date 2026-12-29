/*
 * Planer Monet v1.7.1
 * Autor: Mavionis
 *
 * Przegląd > Budynki: uruchom skrypt. (Na innym ekranie przenosi do Przeglądu > Budynki ze wszystkimi wioskami.)
 *
 * Pomaga w biciu złotych monet:
 *  - sam wybiera, w których Pałacach bić monety: jak najmniej Pałaców (mniej flag do pilnowania, większe grupy),
 *    tak, żeby najdłuższa trasa kupców nie przekroczyła ustawionej (domyślnie 4,5 pola); reszta wysyła do najbliższego.
 *    Działa też, gdy Pałac jest prawie wszędzie.
 *  - pokazuje czas kupców w jedną stronę (z prędkości świata) i pozwala ustawić największą liczbę Pałaców,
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
	const VERSION = 'v1.7.1';
	const NS = 'PlanerMonet';
	const COIN = { wood: 28000, stone: 30000, iron: 25000 };   // koszt 1 monety bez flagi
	const PACKAGE = 0.10;                                        // pakiet surowców: 10% pojemności spichlerza
	const TOP_FLAG = 0.23;                                       // flaga poziomu 8 (poziom 9 to 24%); z Bonusem flagi −46%
	const PALACE_REQ = { main: 20, smith: 20, market: 10 };
	const REQ_NAMES = tx({ main: 'Ratusz', smith: 'Kuźnia', market: 'Rynek' }, { main: 'Headquarters', smith: 'Smithy', market: 'Market' });

	const DEFAULTS = { skip: '', useQueued: true, bonusMin: 6, choice: null, far: 4.5, max: null };

	// ---------- Narzędzia ----------
	const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const notify = (msg, type = 'InfoMessage') => {
		if (typeof UI !== 'undefined' && UI[type]) { UI[type](esc(msg)); } else { alert(msg); }
	};
	const storageKey = key => `${NS}_${game_data.world}_${game_data.player.id}_${key}`;
	const storageGet = key => { try { return JSON.parse(localStorage.getItem(storageKey(key))); } catch (e) { return null; } };
	const storageSet = (key, val) => { try { localStorage.setItem(storageKey(key), JSON.stringify(val)); } catch (e) { /* brak miejsca */ } };
	const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const fmt = n => Math.round(n).toLocaleString(tx('pl-PL', 'en-GB'));
	const f1 = n => n.toFixed(1).replace('.', tx(',', '.'));
	// Kupiec: 6 minut na pole podzielone przez prędkość świata; null = prędkość nieznana, wtedy pokazujemy same pola
	let minPerField = null;
	const time = d => {
		const m = Math.round(d * minPerField);
		return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
	};
	const withTime = d => f1(d) + (minPerField ? ` (${time(d)})` : '');
	// odmiana: 1 wioska, 2 wioski, 5 wiosek, 22 wioski
	const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
	// nazwy z liczbą w obu językach
	const palacesWord = n => tx(plural(n, 'Pałac', 'Pałace', 'Pałaców'), n === 1 ? 'Academy' : 'Academies');
	const villagesWord = n => tx(plural(n, 'wioska', 'wioski', 'wiosek'), n === 1 ? 'village' : 'villages');
	const coinsWord = n => tx(plural(n, 'moneta', 'monety', 'monet'), n === 1 ? 'coin' : 'coins');
	// pojemność spichlerza z poziomu (poziom 30 = 400 000)
	const storageCap = lvl => (lvl > 0 ? Math.round(1000 * Math.pow(1.2294934, lvl - 1)) : 0);

	function loadSettings() {
		const s = Object.assign({}, DEFAULTS, storageGet('ustawienia') || {});
		s.bonusMin = Math.max(1, parseInt(s.bonusMin, 10) || DEFAULTS.bonusMin);
		s.choice = Number(s.choice) || null;
		s.far = Math.max(1, Number(String(s.far).replace(',', '.')) || DEFAULTS.far);
		s.max = parseInt(s.max, 10) > 0 ? parseInt(s.max, 10) : null;
		return s;
	}

	// „500|500 501|502” → współrzędne; działa też numer z końca nazwy („7”, „101-106”) albo cała nazwa
	function nameMatcher(text) {
		const coords = new Set();
		const rest = String(text || '').replace(/(\d{1,3})\s*\|\s*(\d{1,3})/g, (m, x, y) => { coords.add(`${Number(x)}|${Number(y)}`); return ','; });
		const parts = rest.split(/[,;\n]+/).map(p => p.trim()).filter(Boolean);
		const ranges = [], names = [];
		parts.forEach(p => {
			const m = p.match(/^(\d+)\s*[-–]\s*(\d+)$/);
			if (m) { ranges.push([Number(m[1]), Number(m[2])]); }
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
			const name = String(label.data('text') ?? label.attr('data-text') ?? '').trim();
			const m = label.text().match(/\((\d{1,3})\|(\d{1,3})\)\s*K\d+\s*$/);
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

	// surowce i monety na jedną falę pakietów (glina ogranicza – moneta potrzebuje jej najwięcej)
	function coinsPerWave(group, discount) {
		const members = [group.palace, ...group.senders.map(s => s.v)];
		const res = members.reduce((t, v) => t + storageCap(v.storage) * PACKAGE, 0);
		const per = Object.keys(COIN).map(r => res / (COIN[r] * (1 - discount)));
		return { res, coins: Math.floor(Math.min(...per)) };
	}

	// Wybiera Pałace tak, żeby każda wioska miała któryś w zasięgu „limit”: jak najmniej Pałaców, a przy podanym max
	// najwyżej tyle, żeby bez Pałacu w zasięgu zostało jak najmniej wiosek. Zwraca { palaces, left }.
	function choosePalaces(villages, palaces, limit, max) {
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
		while (left && used.size < (max || Infinity)) {
			const b = top(palaces.map((_, p) => p).filter(p => !used.has(p)), gain);
			if (!b || !b.x) { break; }
			add(b.p);
		}
		let best = { set: [...used], left };
		// ulepszanie: zdejmij najmniej potrzebny Pałac i dołóż inny tam, gdzie brakuje; wioski, które często zostają bez Pałacu, ważą więcej
		for (let step = 1; step <= 3000 && used.size > 1 && !(max && !left); step++) {
			if (left < best.left || (left === best.left && used.size < best.set.length)) { best = { set: [...used], left }; }
			if (!left) { const b = top([...used], p => -loss(p)); remove(b.p); moved[b.p] = step; continue; }
			const out = top([...used], p => -loss(p));
			remove(out.p); moved[out.p] = step;
			const open = count.map((c, i) => i).filter(i => !count[i]);
			const i = open[(step * 7919) % open.length];
			const b = top(near[i].filter(p => p !== out.p && !used.has(p)), gain) || out;
			add(b.p); moved[b.p] = step;
			count.forEach((c, k) => { if (!c) { weight[k]++; } });
		}
		if (left < best.left || (left === best.left && used.size < best.set.length)) { best = { set: [...used], left }; }
		return { palaces: best.set.map(p => palaces[p]), left: best.left };
	}

	function analyse(villages, s) {
		const skip = nameMatcher(s.skip);
		const isPalace = v => v.palace || (s.useQueued && v.queuedPalace);
		const allPalaces = villages.filter(v => isPalace(v) && !skip(v));
		if (!allPalaces.length) { throw tx('Nie ma żadnej wioski z Pałacem.', 'There is no village with an Academy.'); }
		// wioski dalej niż s.far pól od każdego Pałacu nie biorą udziału (np. osobna wyspa)
		let tooFar = villages.filter(v => !skip(v) && !isPalace(v) && Math.min(...allPalaces.map(p => dist(v, p))) > s.far);
		let active = villages.filter(v => !skip(v) && !tooFar.includes(v));
		// Warianty: ile Pałaców bije monety i jaka jest wtedy najdłuższa trasa kupców. Mniej Pałaców = mniej flag
		// do pilnowania i większe grupy, ale dłuższe trasy i wolniejsze fale. Zdjęty Pałac wysyła surowce jak zwykła wioska.
		const best = assign(active, allPalaces);
		const variants = new Map(); // liczba Pałaców → { palaces, longest }
		const keep = (list) => {
			const r = assign(active, list);
			const d = r.longest ? r.longest.d : 0;
			if (d > s.far + 1e-9) { return; }
			const old = variants.get(list.length);
			if (!old || d < old.longest - 1e-9) { variants.set(list.length, { palaces: list.slice(), longest: d }); }
		};
		keep(allPalaces);
		// dla progów co 0,5 pola i dla samego „Kupcy najdalej”
		for (let limit = Math.max(1, Math.ceil((best.longest ? best.longest.d : 0) * 2) / 2); limit < s.far; limit += 0.5) {
			keep(choosePalaces(active, allPalaces, limit).palaces);
		}
		keep(choosePalaces(active, allPalaces, s.far).palaces);
		// tylko warianty, w których mniej Pałaców naprawdę wydłuża trasę mniej niż wariant z jeszcze mniejszą liczbą
		const list = [...variants.entries()].map(([count, v]) => Object.assign({ count }, v)).sort((a, b) => b.count - a.count)
			.filter((v, i, arr) => !arr.some(o => o.count < v.count && o.longest <= v.longest + 1e-9));
		// zalecany: najmniej Pałaców, przy których żadna trasa nie przekracza „Kupcy najdalej”
		const recommended = list[list.length - 1];
		let chosen = list.find(v => v.count === s.choice && !(v.count > s.max && s.max)) || recommended;
		// Podany limit Pałaców jest ważniejszy niż „Kupcy najdalej”: obejmij wszystkie wioski, wydłużając trasy tylko tyle, ile trzeba
		let limited = false;
		if (s.max && chosen.count > s.max) {
			limited = true;
			tooFar = [];
			active = villages.filter(v => !skip(v));
			const steps = [...new Set(active.flatMap(v => allPalaces.map(p => dist(v, p))))].filter(d => d > s.far).sort((a, b) => a - b);
			let pick = null, low = 0, high = steps.length - 1;
			while (low <= high) { // najkrótsza trasa, przy której tyle Pałaców wystarcza
				const mid = (low + high) >> 1, c = choosePalaces(active, allPalaces, steps[mid], s.max);
				if (c.left) { low = mid + 1; } else { pick = c.palaces; high = mid - 1; }
			}
			chosen = { count: pick.length, palaces: pick, longest: assign(active, pick).longest.d };
		}
		const palaces = chosen.palaces;
		const resting = allPalaces.filter(p => !palaces.includes(p));
		const now = assign(active, palaces);
		// ranking: najwięcej surowców na falę → najlepsza flaga
		const ranking = now.groups.map(g => {
			const base = coinsPerWave(g, 0), top = coinsPerWave(g, TOP_FLAG), bonus = coinsPerWave(g, 2 * TOP_FLAG);
			return Object.assign(g, { base, top, bonus, far: g.senders.reduce((m, x) => Math.max(m, x.d), 0) });
		}).sort((a, b) => b.base.res - a.base.res || b.senders.length - a.senders.length || a.palace.id - b.palace.id);
		// gdzie nowy Pałac: każda wioska bez Pałacu jako kandydat
		const candidates = active.filter(v => !isPalace(v)).map(c => {
			const after = assign(active, palaces.concat(c));
			const g = after.groups.find(x => x.palace.id === c.id);
			const missing = Object.keys(PALACE_REQ).filter(k => c[k] < PALACE_REQ[k]).map(k => `${REQ_NAMES[k]} ${c[k]}/${PALACE_REQ[k]}`);
			return { c, after, takes: g.senders.length, missing };
		}).sort((a, b) => (a.after.longest ? a.after.longest.d : 0) - (b.after.longest ? b.after.longest.d : 0) || a.after.avg - b.after.avg || b.takes - a.takes)
			.slice(0, 5);
		return { active, skipped: villages.filter(skip).length, tooFar, limited, palaces, resting, best, now, ranking, candidates, variants: list, recommended, chosen };
	}

	// ---------- Panel ----------
	function render(s, villages) {
		$('#' + NS).remove();
		if (!$('#' + NS + '_css').length) {
			$('head').append(`<style id="${NS}_css">#${NS} label{display:inline;margin:0;white-space:nowrap}#${NS} input[type=text]{vertical-align:middle}
				#${NS} input[type=checkbox]{vertical-align:middle;margin:0 3px 0 0}#${NS} small{color:#5a4a2a}#${NS} td.num{text-align:right}</style>`);
		}
		$($('#content_value').length ? '#content_value' : '#mobileContent').first().prepend(`
			<div id="${NS}" class="vis" style="padding:8px;margin-bottom:10px">
				<h3 style="margin:0 0 6px 0">${NAME} <small>${VERSION}</small></h3>
				<table class="vis" style="width:100%">
					<tr><th colspan="2">${tx(`Ustawienia`, `Settings`)}</th></tr>
					<tr><td style="width:210px">${tx(`Pomiń wioski`, `Skip villages`)}</td><td><input type="text" id="${NS}_skip" value="${esc(s.skip)}" style="width:220px" placeholder="${tx(`np. 500|500 501|502`, `e.g. 500|500 501|502`)}">
						<small>${tx(`– możesz zostawić puste. Wpisz współrzędne wiosek, których skrypt ma nie liczyć`, `– can be left empty. Enter the coordinates of villages the script should leave out`)}</small></td></tr>
					<tr><td>${tx('Kupcy najdalej', 'Longest merchant route')}</td><td><input type="text" id="${NS}_far" value="${String(s.far).replace('.', tx(',', '.'))}" style="width:35px"> <span id="${NS}_farUnit"></span>${minPerField
						? `, ${tx('czyli', 'which is')} <input type="text" id="${NS}_min" value="${Math.round(s.far * minPerField)}" style="width:35px"> ${tx(`min drogi w jedną stronę`, `min one way`)}` : ''}
						<small>${tx(`– im bliżej, tym szybciej dochodzą surowce, ale potrzeba więcej Pałaców i flag`, `– shorter routes deliver resources faster, but need more Academies and flags`)}</small></td></tr>
					<tr><td>${tx(`Najwięcej Pałaców`, `Maximum number of Academies`)}</td><td><input type="text" id="${NS}_max" value="${s.max || ''}" style="width:35px">
						<small>${tx(`– możesz zostawić puste. Wpisz np. tyle, ile masz dobrych flag. Gdy Pałaców jest mało, kupcy mogą iść dalej, niż ustawiono wyżej`, `– can be left empty. For example, the number of good flags you have. With few Academies, merchants may travel further than set above`)}</small></td></tr>
					<tr><td>${tx('Pałac w budowie', 'Academy under construction')}</td><td><label><input type="checkbox" id="${NS}_queued" ${s.useQueued ? 'checked' : ''}> ${tx(`licz jak gotowy Pałac`, `count it as finished`)}</label></td></tr>
					<tr><td>${tx('Bonus flagi', 'Flag Booster')}</td><td>${tx('włączaj, gdy surowce wysyła co najmniej', 'use it when resources are sent by at least')} <input type="text" id="${NS}_bonus" value="${s.bonusMin}" style="width:30px"> <span id="${NS}_bonusUnit"></span></td></tr>
				</table>
				<div id="${NS}_out"></div>
			</div>`);
		const redraw = () => {
			const cur = {
				skip: String($(`#${NS}_skip`).val()),
				choice: (storageGet('ustawienia') || {}).choice || null,
				far: Math.max(1, Number(String($(`#${NS}_far`).val()).replace(',', '.')) || DEFAULTS.far),
				max: parseInt($(`#${NS}_max`).val(), 10) > 0 ? parseInt($(`#${NS}_max`).val(), 10) : null,
				useQueued: $(`#${NS}_queued`).is(':checked'), bonusMin: Math.max(1, parseInt($(`#${NS}_bonus`).val(), 10) || DEFAULTS.bonusMin)
			};
			storageSet('ustawienia', cur);
			try { $(`#${NS}_out`).html(results(analyse(villages, cur), cur)); }
			catch (ex) { $(`#${NS}_out`).html(`<p style="color:#b00"><b>${esc(typeof ex === 'string' ? ex : tx('Błąd obliczeń.', 'Calculation error.'))}</b></p>`); if (typeof ex !== 'string') { console.error(NAME, ex); } }
		};
		// pola i minuty to jedno ustawienie: zmiana jednego przelicza drugie
		const number = id => Number(String($(`#${NS}_${id}`).val()).replace(',', '.')) || 0;
		const units = () => {
			const far = number('far');
			$(`#${NS}_farUnit`).text(tx(Number.isInteger(far) ? plural(far, 'pole', 'pola', 'pól') : 'pola', far === 1 ? 'field' : 'fields'));
			$(`#${NS}_bonusUnit`).text(villagesWord(number('bonus')));
		};
		units();
		let timer = null;
		$('#' + NS).on('input', 'input:not([readonly])', function () {
			if (this.id === NS + '_far' && minPerField) { $(`#${NS}_min`).val(Math.round(number('far') * minPerField) || ''); }
			if (this.id === NS + '_min') { $(`#${NS}_far`).val(String(Math.round(number('min') / minPerField * 100) / 100).replace('.', tx(',', '.'))); }
			if ([NS + '_far', NS + '_min', NS + '_max'].includes(this.id)) { storageSet('ustawienia', Object.assign(loadSettings(), { choice: null })); }
			units();
			clearTimeout(timer);
			timer = setTimeout(redraw, 400); // licz dopiero, gdy gracz skończy pisać
		});
		$('#' + NS).on('click', `.${NS}_choose`, function (e) {
			e.preventDefault();
			storageSet('ustawienia', Object.assign(loadSettings(), { choice: Number($(this).data('count')) }));
			redraw();
		});
		// [współrzędne]: pokaż listę „x|y x|y …” do skopiowania i spróbuj wstawić ją do schowka
		$('#' + NS).on('click', `.${NS}_copy`, function (e) {
			e.preventDefault();
			const text = String($(this).data('coords'));
			const box = $(`#${NS}_copybox`).show();
			box.find('input').val(text).trigger('focus').trigger('select');
			try { navigator.clipboard && navigator.clipboard.writeText(text).catch(() => {}); } catch (ex) { /* zostaje ręczne kopiowanie */ }
		});
		redraw();
	}

	function results(a, s) {
		const L = a.now.longest;
		const tag = v => esc(v.name) + (v.queuedPalace && !v.palace ? ` <small>${tx('(w budowie)', '(under construction)')}</small>` : '');
		const rank = a.ranking.map((g, i) => {
			const bonus = g.senders.length >= s.bonusMin;
			return `<tr>
				<td class="num">${i + 1}.</td><td><b>${tag(g.palace)}</b></td>
				<td class="num">${g.senders.length || `<small>${tx('sama', 'alone')}</small>`}</td>
				<td class="num">${g.senders.length ? f1(g.far) + (minPerField ? `<br><small>${time(g.far)}</small>` : '') : '–'}</td>
				<td class="num">${fmt(g.base.res)}</td>
				<td class="num">${fmt(g.base.coins)} → ${fmt(g.top.coins)}</td>
				<td>${i === 0 ? `<b>${tx('najlepsza', 'best')}</b>` : tx(`${i + 1}. najlepsza`, `no. ${i + 1}`)}</td>
				<td>${bonus ? `<b style="color:#060">${tx('TAK', 'YES')}</b> <small>+${fmt(g.bonus.coins - g.top.coins)} ${coinsWord(g.bonus.coins - g.top.coins)}/${tx('falę', 'wave')}</small>` : `<small>${tx('nie', 'no')}</small>`}</td>
				<td>${g.senders.length ? g.senders.slice().sort((p, q) => p.d - q.d).map(x => `${esc(x.v.name)} <small>(${f1(x.d)}${minPerField ? `, ${time(x.d)}` : ''})</small>`).join(', ')
					+ ` <a href="#" class="${NS}_copy" data-coords="${g.senders.map(x => `${x.v.x}|${x.v.y}`).join(' ')}" title="${tx(`współrzędne do „Dodaj współrzędne” w grupach ręcznych`, `coordinates to paste into Manual Groups`)}">[${tx('współrzędne', 'coordinates')}]</a>` : `<small>${tx('tylko własne surowce', 'only its own resources')}</small>`}</td></tr>`;
		}).join('');
		const cand = a.candidates.map(x => `<tr>
			<td><b>${esc(x.c.name)}</b> <small>${x.c.x}|${x.c.y}</small></td>
			<td class="num">${withTime(x.after.longest ? x.after.longest.d : 0)} <small>${tx('teraz', 'now')} ${withTime(L ? L.d : 0)}</small></td>
			<td class="num">${withTime(x.after.avg)} <small>${tx('teraz', 'now')} ${withTime(a.now.avg)}</small></td>
			<td class="num">${x.takes}</td>
			<td>${x.missing.length ? `<span style="color:#b00">${tx('brakuje', 'missing')}: ${x.missing.join(', ')}</span>` : `<span style="color:#060">${tx('spełnia wymagania', 'meets the requirements')}</span>`}</td></tr>`).join('');
		const variants = a.variants.map(v => `<tr${v === a.chosen ? ' style="font-weight:bold"' : ''}>
			<td class="num">${v.count}</td><td class="num">${withTime(v.longest)}</td>
			<td>${v === a.recommended ? `<b style="color:#060">${tx('zalecany', 'recommended')}</b>` : ''}</td>
			<td>${v === a.chosen ? tx('✓ wybrany', '✓ selected') : s.max && v.count > s.max ? `<small>${tx('ponad limit', 'over the limit')}</small>` : `<a href="#" class="${NS}_choose" data-count="${v.count}">${tx('wybierz', 'select')}</a>`}</td></tr>`).join('');
		return `
			${a.limited ? '' : `<details style="margin:8px 0 0 0" ${a.chosen !== a.recommended ? 'open' : ''}><summary style="cursor:pointer"><b>${tx(`Ile Pałaców ma bić monety?`, `How many Academies should mint coins?`)}</b>
				<small>${tx('Wybrany wariant', 'Selected option')}: ${a.chosen.count} ${palacesWord(a.chosen.count)}, ${tx('najdłuższa trasa', 'longest route')} ${f1(a.chosen.longest)} ${tx('pola', 'fields')}${minPerField ? `, ${time(a.chosen.longest)}` : ''} ${tx(`– kliknij, żeby porównać`, `– click to compare`)}</small></summary>
				<table class="vis" style="margin-top:4px">
					<tr><th>${tx('Pałaców', 'Academies')}</th><th>${tx('Najdłuższa trasa (pola)', 'Longest route (fields)')}</th><th></th><th></th></tr>${variants}</table>
				<small>${tx(`Mniej Pałaców = mniej flag do pilnowania i większe grupy, ale dłuższe trasy kupców i wolniejsze fale.
					Zalecany = najmniej Pałaców w zasięgu „Kupcy najdalej”.`,
					`Fewer Academies = fewer flags to manage and bigger groups, but longer merchant routes and slower waves.
					Recommended = the fewest Academies within the “Longest merchant route”.`)}</small></details>`}
			<p style="margin:8px 0 4px 0">${tx('Bij monety w', 'Mint coins in')} <b>${a.palaces.length}</b> ${tx(a.palaces.length === 1 ? 'Pałacu' : 'Pałacach', palacesWord(a.palaces.length))}, ${tx('wysyłające', 'sending villages')}: <b>${a.active.length - a.palaces.length}</b>${a.skipped ? `, ${tx('pominięte', 'skipped')}: ${a.skipped}` : ''}.
				${a.resting.length ? `<br>${tx(a.resting.length === 1 ? 'Pałac, który lepiej niech <b>wysyła</b>, a nie bije' : 'Pałace, które lepiej niech <b>wysyłają</b>, a nie biją', `${a.resting.length === 1 ? 'Academy' : 'Academies'} that should <b>send</b> resources instead of minting`)}: <b>${a.resting.length <= 12 ? a.resting.map(v => esc(v.name)).join(', ') : `${a.resting.length} ${villagesWord(a.resting.length)}`}</b> <small>– ${tx(a.resting.length === 1 ? 'wysyła surowce jak zwykła wioska' : 'wysyłają surowce jak zwykłe wioski', a.resting.length === 1 ? 'sends like a normal village' : 'they send like normal villages')}</small>` : ''}
				${a.tooFar.length ? `<br>${tx(`Za daleko od Pałaców, pomijam`, `Too far from any Academy, left out`)}: <small>${a.tooFar.map(v => esc(v.name)).join(', ')}</small>` : ''}<br>
				${tx('Najdłuższa trasa', 'Longest route')}: <b>${L ? `${f1(L.d)} ${tx('pola', 'fields')}${minPerField ? `, ${time(L.d)} ${tx('w jedną stronę', 'one way')}` : ''}` : '–'}</b>${L ? ` <small>(${esc(L.v.name)} → ${esc(L.p.name)}) ${tx(`– to ona wyznacza tempo fal`, `– it sets the pace of the waves`)}</small>` : ''}
				${a.limited ? `<br><small>${a.chosen.count} ${palacesWord(a.chosen.count)} ${tx(`to za mało na trasy do ${f1(s.far)} pola, więc kupcy idą dalej.`, `${a.chosen.count === 1 ? 'is' : 'are'} not enough for routes up to ${f1(s.far)} fields, so merchants travel further.`)}</small>` : ''}</p>
			<div style="overflow-x:auto"><table class="vis" style="width:100%">
				<tr><th colspan="9">${tx(`Gdzie bić monety, skąd brać surowce, jaka flaga`, `Where to mint coins, where to get resources, which flag`)}</th></tr>
				<tr><th>#</th><th>${tx('Bij monety w', 'Mint in')}</th><th>${tx('Wiosek wysył.', 'Sending villages')}</th><th>${tx('Najdalej (pola)', 'Farthest (fields)')}</th><th>${tx('Surowce/falę', 'Resources/wave')}<br><small>${tx('każdego rodzaju', 'of each type')}</small></th>
					<th>${tx('Monet/falę', 'Coins/wave')}<br><small>${tx('bez flagi → z flagą', 'no flag → with flag')}</small></th><th>${tx('Flaga', 'Flag')}</th><th>${tx('Bonus flagi', 'Flag Booster')}<br><small>${tx('dodatkowe monety', 'extra coins')}</small></th><th>${tx('Pobieraj surowce z', 'Get resources from')} <small>(${tx('odległość', 'distance')})</small></th></tr>
				${rank}
			</table></div>
			<p style="margin:4px 0 2px 0">${tx(`Współrzędne wszystkich Pałaców do bicia (np. grupa „Monety”)`, `Coordinates of all minting villages (e.g. for a “Coins” group)`)}: <a href="#" class="${NS}_copy" data-coords="${a.ranking.map(g => `${g.palace.x}|${g.palace.y}`).join(' ')}">[${tx('współrzędne', 'coordinates')}]</a></p>
			<div id="${NS}_copybox" style="display:none;margin:2px 0"><input type="text" readonly style="width:95%"> <br><small>${tx(`Skopiowane do schowka (jeśli przeglądarka pozwoliła) – wklej w Grupy &gt; Ręczne grupy &gt; „Dodaj współrzędne”.`, `Copied to the clipboard (if the browser allowed it) – paste into Overviews &gt; Groups &gt; Manual Groups.`)}</small></div>
			<p style="margin:4px 0 8px 0"><small>${tx(`Najlepszą flagę „Obniżenie kosztu monet” zakładaj na 1. miejscu, drugą na 2. itd. Monety „z flagą” i z Bonusem liczę dla flagi −23%; słabsza da mniej. Fala = pakiet surowców (10% spichlerza) w każdej wiosce grupy.
				Bonus flagi opłaca się przy intensywnych falach (ok. 30+ pakietów w 48 h); zmiana flagi kasuje bonus.`,
				`Put your best “Lower coin costs” flag on no. 1, the second best on no. 2 and so on. Coins “with flag” and with the Flag Booster are calculated for a −23% flag; a weaker one gives less. Wave = a resource package (10% of the warehouse) in every village of the group.
				The Flag Booster pays off with intensive waves (about 30+ packages in 48 h); changing the flag ends the boost.`)}</small></p>
			<div style="overflow-x:auto"><table class="vis" style="width:100%">
				<tr><th colspan="5">${tx(`Gdzie zbudować nowy Pałac – najlepsze miejsca`, `Where to build a new Academy – best places`)}</th></tr>
				<tr><th>${tx('Wioska', 'Village')}</th><th>${tx('Najdłuższa trasa', 'Longest route')}</th><th>${tx('Średnia trasa', 'Average route')}</th><th>${tx('Przejmie wiosek', 'Villages taken over')}</th><th>${tx('Wymagania', 'Requirements')}</th></tr>
				${cand || `<tr><td colspan="5"><small>${tx('każda wioska ma już Pałac', 'every village already has an Academy')}</small></td></tr>`}
			</table></div>`;
	}

	// ---------- Start ----------
	function main() {
		if (typeof game_data === 'undefined') { notify(`${NAME}: ${tx(`uruchom skrypt w grze.`, `run the script in the game.`)}`); return; }
		const url = location.href;
		const onBuildings = game_data.screen === 'overview_villages' && (game_data.mode === 'buildings' || /[?&]mode=buildings(&|$)/.test(url));
		// zawsze wszystkie wioski: strona „wszystkie” i grupa „wszystkie” (gra pamięta ostatnio wybraną grupę)
		const allGroup = String(game_data.group_id ?? '0') === '0';
		if (!onBuildings || !/[?&]page=-1(&|$)/.test(url) || !allGroup) {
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

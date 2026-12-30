// Tymczasowy podgląd strony Rozkazy → Ataki (do usunięcia). Tylko czyta stronę i pokazuje tekst na ekranie.
(function () {
	const p = new URLSearchParams(location.search);
	if (p.get('mode') !== 'commands' || p.get('type') !== 'attack') {
		location.href = '/game.php?village=' + game_data.village.id + '&screen=overview_villages&mode=commands&type=attack&page=-1';
		return;
	}
	const q = s => [...document.querySelectorAll(s)];
	const short = e => e ? e.outerHTML.replace(/ (href|value|onclick|style)="[^"]*"/g, '').replace(/src="[^"]*\/([^"\/]*)"/g, 'src="$1"').replace(/\s+/g, ' ') : 'brak';
	const tag = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className ? '.' + String(e.className).trim().replace(/\s+/g, '.') : '');
	const r = q('tr').filter(x => /\d+\|\d+\)/.test(x.textContent) && !x.querySelector('table') && x.children.length > 2)[0], path = [];
	for (let e = r; e && e !== document.documentElement; e = e.parentElement) { path.push(tag(e)); }
	const next = r && r.nextElementSibling, table = r && r.closest('table');
	const text = 'PODGLĄD 3\n\n' + [
		'tabele ' + q('#commands_table').length + ', quickedit ' + q('.quickedit').length + ', w tabeli z data-id ' + q('#commands_table .quickedit[data-id]').length + ', unit-item ' + q('td.unit-item').length,
		'okno licznika ' + q('#LicznikFejkow .res b').map(b => b.textContent).join(' '),
		'DROGA: ' + path.join(' < '), 'NAGŁÓWEK: ' + short(table && table.querySelector('tr')).slice(0, 300),
		'WIERSZ 1: ' + short(r).slice(0, 1100), 'WIERSZ 2: ' + short(next).slice(0, 2200)
	].join('\n\n');
	const box = document.createElement('div');
	box.style.cssText = 'position:fixed;inset:0;z-index:999999;background:#fff;color:#000;font:11px/14px monospace;padding:8px;overflow:auto;white-space:pre-wrap;word-break:break-all;user-select:text;-webkit-user-select:text';
	box.textContent = text;
	const x = document.createElement('button');
	x.textContent = 'Zamknij'; x.style.cssText = 'display:block;margin-top:10px;padding:10px'; x.onclick = () => box.remove();
	box.append(x); document.body.append(box);
})();

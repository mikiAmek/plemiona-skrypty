// Tymczasowy podgląd budowy strony rozkazów (do usunięcia). Tylko czyta stronę i pokazuje tekst na ekranie.
(function () {
	const q = s => [...document.querySelectorAll(s)], t = q('#commands_table')[0];
	const short = e => e ? e.outerHTML.replace(/(href|value|onclick)="[^"]*"/g, '').replace(/src="[^"]*\/([^"\/]*)"/g, 'src="$1"').replace(/\s+/g, ' ') : 'brak';
	const rows = t ? [...t.querySelectorAll('tr')] : [], i = rows.findIndex(r => /\d+\|\d+/.test(r.textContent));
	const text = [
		'mobile ' + window.mobile + ', tabele ' + q('#commands_table').length + ', wiersze ' + rows.length,
		'quickedit ' + q('.quickedit').length + ', z data-id ' + q('#commands_table .quickedit[data-id]').length + ', unit-item ' + q('td.unit-item').length,
		'units ' + (window.game_data && game_data.units || 'brak'),
		'obrazki ' + (t ? [...t.querySelectorAll('img')].slice(0, 15).map(x => (x.getAttribute('src') || '-').split('/').pop()) : '-'),
		'WIERSZ 1: ' + short(rows[i]).slice(0, 900),
		'WIERSZ 2: ' + short(rows[i] && rows[i].nextElementSibling).slice(0, 700)
	].join('\n\n');
	const box = document.createElement('div');
	box.style.cssText = 'position:fixed;inset:0;z-index:999999;background:#fff;color:#000;font:11px/14px monospace;padding:8px;overflow:auto;white-space:pre-wrap;word-break:break-all;user-select:text;-webkit-user-select:text';
	box.textContent = text;
	const x = document.createElement('button');
	x.textContent = 'Zamknij'; x.style.cssText = 'display:block;margin-top:10px;padding:10px'; x.onclick = () => box.remove();
	box.append(x); document.body.append(box);
})();

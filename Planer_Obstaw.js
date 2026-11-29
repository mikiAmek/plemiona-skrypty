/* Planer obstaw v1.2.0 — niezależny prototyp do testów na Beta zz1.
 * Odczytuje wyłącznie aktualną tabelę masowego wsparcia. Nie wysyła rozkazów,
 * nie pobiera danych z sieci. Opcjonalne All + wpisanie wyłącznie na Beta zz1,
 * eksperymentalnie, po ręcznym uruchomieniu i wyraźnej zgodzie użytkownika.
 * Na profilu wioski jawne uruchomienie otwiera natywny ekran wsparcia dla tego celu.
 * Uzupełnianie istniejących, aktywnych pól wymaga oddzielnego kliknięcia.
 * Zatwierdzenie przez administrację jest wymagane przed użyciem na live.
 */
(function () {
    'use strict';
    const VERSION = '1.2.0';
    const STORAGE = 'planer-obstaw.settings.v1';
    const PANEL = 'po-planner-v1';
    const UNITS = ['spear', 'sword', 'archer', 'heavy', 'spy'];
    const LABEL = {spear:'Piki', sword:'Miecze', archer:'Łuki', heavy:'CK', spy:'Zwiad'};
    const WEIGHT = {spear:1, sword:1, archer:1, heavy:6, spy:0};
    const DEF = UNITS.filter(u => u !== 'spy');
    const zeros = () => Object.fromEntries(UNITS.map(u => [u,0]));
    const sum = (obj, keys=UNITS) => keys.reduce((a,u)=>a+(obj[u]||0),0);
    const deff = (obj, weights) => DEF.reduce((a,u)=>a+(obj[u]||0)*weights[u],0);
    const number = x => Number.isSafeInteger(Number(x)) && Number(x)>=0 ? Number(x) : 0;
    const fmt = n => n.toLocaleString('pl-PL');
    const duration = text => {
        const m = String(text||'').match(/(\d+):(\d{2}):(\d{2})/);
        return m && +m[2]<60 && +m[3]<60 ? (+m[1]*3600 + +m[2]*60 + +m[3])*1000 : null;
    };
    const coord = text => String(text||'').match(/\b(\d{1,3})\s*\|\s*(\d{1,3})\b/)?.slice(1).map(Number);
    const dateText = t => new Date(t).toLocaleString('pl-PL',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
    function serverNow(doc) {
        const d=doc.querySelector('#serverDate')?.textContent.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
        const t=doc.querySelector('#serverTime')?.textContent.match(/(\d{1,2}):(\d{2}):(\d{2})/);
        return d&&t ? new Date(+d[3],+d[2]-1,+d[1],+t[1],+t[2],+t[3]).getTime() : null;
    }
    function readTable(doc) {
        const form=doc.querySelector('#place_call_form');
        const table=form?.querySelector('#village_troup_list');
        if(!table) throw Error('Otwórz Plac → Masowe wsparcie w przeglądarce.');
        const x=form.querySelector('#inputx')?.value, y=form.querySelector('#inputy')?.value;
        if(x==null||y==null||!/^\d{1,3}$/.test(x)||!/^\d{1,3}$/.test(y)) throw Error('Nie rozpoznano celu. Wybierz cel w grze.');
        const target=[+x,+y], rows=[];
        const units=UNITS.filter(u=>table.querySelector(`td[data-unit="${u}"][data-count]`));
        for(const tr of table.querySelectorAll('tr.call-village')) {
            const id=tr.id.match(/^call_village_(\d+)$/)?.[1];
            const name=tr.querySelector('td:first-child a')?.textContent.trim()||'';
            const xy=coord(name);
            if(!id||!xy||(xy[0]===target[0]&&xy[1]===target[1])) continue;
            const counts=zeros(), times={};
            for(const u of units) {
                const cell=tr.querySelector(`td[data-unit="${u}"][data-count]`);
                counts[u]=number(cell?.dataset.count);
                times[u]=duration(cell?.title);
            }
            rows.push({id,name,xy,dist:Math.hypot(xy[0]-target[0],xy[1]-target[1]),counts,times});
        }
        return {form,table,target,rows,units};
    }
    // Capped equal shares across villages, preserving proportions of each village's units.
    function quotas(caps, total) {
        const q=caps.map(()=>0); let remaining=Math.min(total,caps.reduce((a,b)=>a+b,0));
        const active=caps.map((c,i)=>({c,i})).sort((a,b)=>a.c-b.c);
        for(let j=0;j<active.length;j++) {
            const {c,i}=active[j]; const share=remaining/(active.length-j);
            q[i]=Math.min(c,share); remaining-=q[i];
        }
        return q;
    }
    function makePlan(rows, o) {
        const w=o.weights, wanted=o.deff, wantSpy=o.spy;
        let eligible=rows.map(r=>{
            const cap=zeros();
            for(const u of UNITS) {
                const t=r.times[u];
                if(!o.enabled[u]|| (u==='spy'?wantSpy===0:wanted===0||w[u]===0)) continue;
                if((o.before!=null||o.after!=null)&&t==null) continue;
                if(o.before!=null&&o.now+t>o.before) continue;
                if(o.after!=null&&o.now+t<o.after) continue;
                cap[u]=Math.max(0,r.counts[u]-o.reserve[u]);
            }
            return {...r,cap,capacity:deff(cap,w),send:zeros()};
        }).filter(r=>r.capacity>=o.min && (r.capacity>0||r.cap.spy>0));
        const score=r=>wanted>0?r.capacity:r.cap.spy;
        const speed=r=>Math.max(...UNITS.filter(u=>r.cap[u]>0).map(u=>r.times[u]??Infinity));
        const cmp={near:(a,b)=>a.dist-b.dist,far:(a,b)=>b.dist-a.dist,
            most:(a,b)=>score(b)-score(a),least:(a,b)=>score(a)-score(b),fast:(a,b)=>speed(a)-speed(b)};
        eligible.sort((a,b)=>(cmp[o.strategy]||cmp.near)(a,b)||a.dist-b.dist||a.id.localeCompare(b.id));
        const chosen=eligible.slice(0,o.limit);
        const q=quotas(chosen.map(r=>r.capacity),wanted);
        chosen.forEach((r,i)=>{
            const fraction=r.capacity?q[i]/r.capacity:0;
            for(const u of DEF) r.send[u]=Math.min(r.cap[u],Math.floor(r.cap[u]*fraction));
        });
        let remaining=wanted-chosen.reduce((a,r)=>a+deff(r.send,w),0);
        // Repair rounding loss without exceeding target or available troops.
        const residual=[];
        chosen.forEach((r,i)=>DEF.forEach(u=>{
            if(w[u]>0&&r.cap[u]>r.send[u]) residual.push({r,i,u,frac:(r.capacity?r.cap[u]*q[i]/r.capacity:0)-r.send[u]});
        }));
        residual.sort((a,b)=>b.frac-a.frac||w[a.u]-w[b.u]||a.i-b.i);
        for(const {r,u} of residual) if(remaining>=w[u]) {
            r.send[u]++;remaining-=w[u];
        }
        for(const {r,u} of residual) {
            const n=Math.min(r.cap[u]-r.send[u],Math.floor(remaining/w[u]));
            if(n>0){r.send[u]+=n;remaining-=n*w[u];}
        }
        // If rounding left an unfillable gap, do not oversend. Show the shortage.
        const qs=quotas(chosen.map(r=>r.cap.spy),wantSpy);
        chosen.forEach((r,i)=>r.send.spy=Math.floor(qs[i]));
        let sp=wantSpy-chosen.reduce((a,r)=>a+r.send.spy,0);
        const spyOrder=chosen.map((r,i)=>({r,f:qs[i]-r.send.spy})).sort((a,b)=>b.f-a.f);
        for(const {r} of spyOrder) if(sp>0&&r.send.spy<r.cap.spy){r.send.spy++;sp--;}
        const selected=chosen.filter(r=>sum(r.send)>0);
        const totals=zeros();selected.forEach(r=>UNITS.forEach(u=>totals[u]+=r.send[u]));
        const groups=o.split?[['spear','archer'],['sword'],['heavy'],['spy']]:[UNITS];
        const batches=groups.map(keys=>({name:o.split?keys.map(u=>LABEL[u]).join(' + '):'Wszystkie jednostki',rows:selected.map(r=>{
            const send=zeros();keys.forEach(u=>send[u]=r.send[u]);
            return {...r,send};
        }).filter(r=>sum(r.send)>0)})).filter(b=>b.rows.length>0);
        return {selected,totals,batches,deff:deff(totals,w),eligible:eligible.length,chosen:chosen.length};
    }
    // Export the pure calculation for offline unit tests; browser entry remains independent.
    if(typeof module==='object'&&module.exports){module.exports={makePlan,quotas,duration,coord,WEIGHT,UNITS};return;}
    // Navigation only, as a separate player-initiated action. No form submission.
    function supportPage(href, activeVillage) {
        const url = new URL(href);
        const params = url.searchParams;
        if (url.pathname !== '/game.php' || params.get('screen') !== 'info_village') return null;
        const target = params.get('id');
        const own = String(activeVillage || params.get('village') || '');
        if (!/^[1-9]\d*$/.test(target || '') || !/^[1-9]\d*$/.test(own)) return null;
        const dest = new URL('/game.php', url.origin);
        dest.search = new URLSearchParams({village: own, screen: 'place', mode: 'call', target});
        return dest.href;
    }
    if (!document.querySelector('#place_call_form #village_troup_list')) {
        const destination = supportPage(window.location.href, typeof game_data === 'object' ? game_data?.village?.id : null);
        if (destination) { window.location.assign(destination); return; }
    }
    const old=document.getElementById(PANEL); if(old){if(typeof old.poShortcut==='function')old.poShortcut();return;}
    let model;
    try {model=readTable(document);}catch(e){alert(e.message);return;}
    const el=(tag,content,attrs={})=>{const n=document.createElement(tag);if(content!=null)n.textContent=content;for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;};
    const panel=el('section',null,{id:PANEL,class:'vis'});
    const style=el('style',`#${PANEL}{padding:10px;margin:8px 0;max-width:100%;box-sizing:border-box;background:#f4e4bc;color:#38280f} #${PANEL} *{box-sizing:border-box} #${PANEL} .po-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px} #${PANEL} label.po-field{display:flex;flex-direction:column;gap:3px;min-width:0;font-weight:bold} #${PANEL} input:not([type=checkbox]),#${PANEL} select{width:100%;min-width:0;min-height:29px;padding:3px} #${PANEL} .po-actions{display:flex;flex-wrap:wrap;gap:6px;margin:9px 0} #${PANEL} .po-actions button{min-height:32px;white-space:normal} #${PANEL} .po-scroll{max-width:100%;overflow:auto} #${PANEL} table{width:100%;border-collapse:collapse} #${PANEL} td,#${PANEL} th{padding:4px;white-space:nowrap;text-align:right} #${PANEL} td:first-child,#${PANEL} th:first-child{text-align:left} #${PANEL} .po-note{font-size:12px;line-height:1.4;margin:5px 0} #${PANEL} .po-warn{color:#9d1e16;font-weight:bold} #${PANEL} .po-ok{color:#245b20;font-weight:bold} #${PANEL} h3{margin:0 0 6px} @media(max-width:560px){#${PANEL} .po-grid{grid-template-columns:repeat(2,minmax(0,1fr))} #${PANEL} input,#${PANEL} select{font-size:16px}}`);
    panel.append(style,el('h3',`Planer obstaw • v${VERSION}`),el('p','Prototyp Beta – bez wysyłania rozkazów i dodatkowych zapytań. Najpierw wybierz cel i grupę w natywnym ekranie gry.',{class:'po-note'}));
    const header=el('p',`Cel: ${model.target.join('|')} • Wioski na stronie: ${model.rows.length}`,{class:'po-ok'});panel.append(header);
    const grid=el('div',null,{class:'po-grid'});panel.append(grid);
    const fields={};
    function field(parent,key,label,type,value,options) {
        const wrap=el('label',label,{class:'po-field'});let input;
        if(type==='select') {input=el('select');options.forEach(([v,l])=>input.append(el('option',l,{value:v})));}
        else {input=el('input',null,{type});if(type==='number'){input.min='0';input.step='1';input.max='1000000000';}}
        input.value=value;wrap.append(input);parent.append(wrap);fields[key]=input;return input;
    }
    field(grid,'deff','Deff (przeliczony)','number',10000);
    field(grid,'spy','Zwiadowcy','number',100);
    field(grid,'limit','Maks. wiosek','number',500);
    field(grid,'min','Min. deffa z wioski','number',0);
    field(grid,'strategy','Wybór wiosek','select','near',[['near','Najbliższe'],['far','Najdalsze'],['most','Najwięcej deffa'],['least','Najmniej deffa'],['fast','Najszybsze (najwolniejsza dostępna jednostka)']]);
    field(grid,'after','Dotarcie po (czas serwera)','datetime-local','');
    field(grid,'before','Dotarcie przed (czas serwera)','datetime-local','');
    const split=el('input',null,{type:'checkbox'}); const splitLabel=el('label');splitLabel.append(split,document.createTextNode(' Rozdziel według prędkości (oddzielne partie)'));panel.append(splitLabel);
    const gd=typeof game_data==='object'&&game_data?game_data:{};
    const beta=String(gd.world)==='zz1' && /(^|\.)beta\.tribalwars\.net$/i.test(location.hostname);
    const accountScope=gd.world&&gd.player?.id ? String(gd.world)+':'+String(gd.player.id) : null;
    const autoAll=el('input',null,{type:'checkbox'});
    if(beta){const l=el('label');l.append(autoAll,document.createTextNode(' Beta: All + wpisz jednym kliknięciem (eksperyment, bez akceptacji administracji)'));panel.append(el('br'),l);}
    const sizeBox=el('div',null,{class:'po-actions'});panel.append(sizeBox);
    panel.append(el('p','Plan obejmuje wyłącznie aktualną stronę/grupę. Ustaw w grze 1000 wiosek na stronę. Przy większym koncie wybierz grupę lub kolejną stronę ręcznie; plan nie obejmuje automatycznie pozostałych stron.',{class:'po-note'}));
    const details=el('details');details.append(el('summary','Ustawienia jednostek i rezerwy'));
    const unitGrid=el('div',null,{class:'po-scroll'}),ut=el('table',null,{class:'vis'});unitGrid.append(ut);details.append(unitGrid);panel.append(details);
    const uh=el('tr');['Jednostka','Użyj','Przelicznik','Rezerwa / wioskę'].forEach(s=>uh.append(el('th',s)));ut.append(uh);
    const uf={};
    for(const u of model.units){const row=el('tr');row.append(el('td',LABEL[u]));const en=el('input',null,{type:'checkbox'});en.checked=true;const wt=el('input',null,{type:'number',min:'0',max:'1000',step:'1'});wt.value=WEIGHT[u];wt.disabled=u==='spy';const re=el('input',null,{type:'number',min:'0',max:'1000000000',step:'1'});re.value=0;for(const i of [en,wt,re]){const td=el('td');td.append(i);row.append(td);}ut.append(row);uf[u]={en,wt,re};}
    const actions=el('div',null,{class:'po-actions'});panel.append(actions);
    const status=el('div','Wybierz parametry i wygeneruj plan.',{class:'po-note','aria-live':'polite'}), output=el('div');panel.append(status,output);
    const button=(parent,label,fn)=>{const b=el('button',label,{type:'button',class:'btn'});b.addEventListener('click',()=>{try{fn();}catch(e){msg(e.message,true);}});parent.append(b);return b;};
    const msg=(s,bad=false)=>{status.textContent=s;status.className=bad?'po-note po-warn':'po-note po-ok';};
    let plan=null, opts=null, targetKey=model.target.join('|'), batchIndex=0, pending=null, completed=[];
    const planKey=()=>accountScope?'planer-obstaw.plan.v2:'+accountScope+':'+targetKey:null;
    const prefKey=accountScope?STORAGE+':'+accountScope:STORAGE;
    const storageGet=k=>{try{return JSON.parse(localStorage.getItem(k)||'null');}catch(_){return null;}};
    function savePrefs(){
        const saved={fields:Object.fromEntries(['deff','spy','limit','min','strategy'].map(k=>[k,fields[k].value])),split:split.checked,autoAll:beta&&autoAll.checked,units:Object.fromEntries(model.units.map(u=>[u,{enabled:uf[u].en.checked,weight:uf[u].wt.value,reserve:uf[u].re.value}]))};
        try{localStorage.setItem(prefKey,JSON.stringify(saved));return true;}catch(_){return false;}
    }
    function savePlan(){
        const key=planKey();if(!key)throw Error('Nie rozpoznano konta/świata. Nie można bezpiecznie zapisać planu.');
        try{localStorage.setItem(key,JSON.stringify({schema:2,target:targetKey,plan,opts,batchIndex,pending,completed,updated:Date.now()}));}catch(_){throw Error('Pamięć lokalna niedostępna lub pełna. Nie można bezpiecznie zachować planu.');}
    }
    function clearPlan(){const key=planKey();if(key)localStorage.removeItem(key);plan=null;opts=null;pending=null;completed=[];batchIndex=0;batchPicker=null;output.replaceChildren();}
    button(sizeBox,'Ustaw pole liczby wiosek na 1000',()=>{const input=document.querySelector('#change_pagesize input[name="page_size"]');if(!input||input.disabled||input.readOnly)throw Error('Nie znaleziono edytowalnego pola liczby wiosek.');input.value='1000';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));msg('Wpisano 1000. Kliknij natywny przycisk Change / Zmień, aby gra przeładowała tabelę.');});
    // Only non-account-specific preferences are saved locally, on request.
    try {
        const saved=storageGet(prefKey)||storageGet(STORAGE);
        if(saved){for(const k of ['deff','spy','limit','min','strategy'])if(saved.fields?.[k]!=null)fields[k].value=String(saved.fields[k]);split.checked=!!saved.split;autoAll.checked=beta&&!!saved.autoAll;for(const u of model.units){const v=saved.units?.[u];if(v){uf[u].en.checked=!!v.enabled;uf[u].wt.value=u==='spy'?0:v.weight;uf[u].re.value=v.reserve;}}}
    } catch (_) { /* Storage may be unavailable; use defaults. */ }
    panel.addEventListener('change',e=>{
        if(e.target===batchPicker||!e.target.matches('input,select'))return;
        const ok=savePrefs();
        msg((ok?'Ustawienia zapisane. ':'Nie udało się zapisać ustawień. ')+(plan?'Bieżący plan pozostaje bez zmian; nowe ustawienia zadziałają przy generowaniu.':'Wygeneruj plan.'),!ok);
    });
    let batchPicker=null;
    function integer(input,name,max=1000000000){const raw=input.value.trim(),v=Number(raw);if(!raw||!Number.isSafeInteger(v)||v<0||v>max)throw Error('Nieprawidłowa wartość: '+name);return v;}
    function settings(){
        const now=serverNow(document);if(now==null)throw Error('Nie udało się odczytać czasu serwera.');
        const after=fields.after.value?new Date(fields.after.value).getTime():null,before=fields.before.value?new Date(fields.before.value).getTime():null;
        if((before!=null&&(!Number.isFinite(before)||before<now))||(after!=null&&!Number.isFinite(after))||(before!=null&&after!=null&&after>before))throw Error('Nieprawidłowy zakres dotarcia.');
        const o={now,after,before,deff:integer(fields.deff,'deff'),spy:integer(fields.spy,'zwiad'),limit:integer(fields.limit,'liczba wiosek',1000),min:integer(fields.min,'minimum'),strategy:fields.strategy.value,split:split.checked,weights:{...WEIGHT},reserve:zeros(),enabled:{}};
        if(!o.limit||(!o.deff&&!o.spy))throw Error('Podaj dodatnią liczbę wiosek i deffa lub zwiadu.');
        for(const u of model.units){o.enabled[u]=uf[u].en.checked;o.weights[u]=u==='spy'?0:integer(uf[u].wt,LABEL[u]+' przelicznik',1000);o.reserve[u]=integer(uf[u].re,LABEL[u]+' rezerwa');}
        return o;
    }
    function renderBatch(){
        const body=output.querySelector('.po-batch');body.replaceChildren();const batch=plan.batches[batchIndex];if(!batch)return;
        if(completed.includes(batchIndex)){body.append(el('p','Ta partia została ręcznie potwierdzona jako wysłana.',{class:'po-ok'}));return;}
        if(pending!==null){body.append(el('p',`Partia ${pending+1} oczekuje na potwierdzenie wysłania. Sprawdź rozkazy w grze, zanim przejdziesz dalej.`,{class:'po-warn'}));const a=el('div',null,{class:'po-actions'});body.append(a);button(a,'Potwierdzam wysłanie partii',confirmPending);button(a,'Nie wysłałem — odblokuj ponowne wpisanie',()=>{if(!confirm('Czy na pewno ta partia nie została wysłana?'))return;const old=pending;pending=null;try{savePlan();}catch(e){pending=old;throw e;}batchIndex=old;renderPlan();});return;}
        const scroll=el('div',null,{class:'po-scroll'}), table=el('table',null,{class:'vis'}),head=el('tr');['Wioska','Odległość',...model.units.map(u=>LABEL[u]),'Dotarcie*'].forEach(s=>head.append(el('th',s)));table.append(head);
        const batchTotals=zeros();
        batch.rows.forEach(r=>{const tr=el('tr');tr.append(el('td',r.name),el('td',r.dist.toFixed(2)));model.units.forEach(u=>{tr.append(el('td',fmt(r.send[u])));batchTotals[u]+=r.send[u];});const times=model.units.filter(u=>r.send[u]>0).map(u=>r.times[u]);tr.append(el('td',times.some(t=>t==null)?'brak danych':dateText((serverNow(document)??opts.now)+Math.max(...times))));table.append(tr);});
        const total=el('tr');total.append(el('th','Razem'),el('td',''));model.units.forEach(u=>total.append(el('th',fmt(batchTotals[u]))));total.append(el('td',''));table.append(total);scroll.append(table);body.append(scroll,el('p','* Przewidywane dotarcie przy wysłaniu teraz (szacunek). Weryfikuj w grze.',{class:'po-note'}));
        body.append(el('p','Wpisz plan po zaznaczeniu All. Na Beta zz1 można eksperymentalnie włączyć All + wpisanie. Pozostałe aktywne pola są zerowane. Skrypt nie wysyła wojsk.',{class:'po-note'}));
        const a=el('div',null,{class:'po-actions'});body.append(a);button(a,'Wpisz plan do formularza',()=>applyBatch(batch));
        button(a,'Pokaż plan do skopiowania',()=>{const t=el('textarea',null,{readonly:'',rows:'8','aria-label':'Plan obstawy'});t.style.width='100%';t.value=`Cel: ${targetKey}\nPartia: ${batch.name}\n`+batch.rows.map(r=>`${r.xy.join('|')} | ${model.units.filter(u=>r.send[u]>0).map(u=>LABEL[u]+': '+r.send[u]).join(', ')}`).join('\n');body.querySelector('textarea')?.remove();body.append(t);});
    }
    function applyBatch(batch){
        const current=readTable(document);if(current.target.join('|')!==targetKey)throw Error('Cel się zmienił. Wygeneruj nowy plan.');
        const now=serverNow(document);if(now==null)throw Error('Nie rozpoznano czasu serwera.');
        const map=new Map(batch.rows.map(r=>[r.id,r]));const selected=new Map(current.rows.map(r=>[r.id,r]));
        if(pending!==null||completed.includes(batchIndex))throw Error('Najpierw rozstrzygnij status poprzedniej partii.');
        // Preflight before touching the native form. No automatic server requests.
        for(const r of batch.rows){const live=selected.get(r.id);if(!live)throw Error('Brak wioski na aktualnej stronie: '+r.name);for(const u of UNITS){const n=r.send[u]||0;if(!n)continue;const t=live.times[u];if(n>Math.max(0,live.counts[u]-opts.reserve[u]))throw Error('Za mało wojsk: '+r.name+' / '+LABEL[u]);if((opts.before!=null||opts.after!=null)&&t==null)throw Error('Brak czasu jednostki: '+r.name);if((opts.before!=null&&now+t>opts.before)||(opts.after!=null&&now+t<opts.after))throw Error('Okno dotarcia się zmieniło. Wygeneruj plan ponownie.');}}
        if(beta&&autoAll.checked&&batch.rows.some(r=>!document.getElementById('call_village_'+r.id)?.querySelector('.troop-request-selector')?.checked)){
            const all=current.table.querySelector('#place_call_select_all');
            if(!all||all.disabled||all.checked)throw Error('Użyj ręcznie natywnego All.');
            // Native checkbox only; never bypass disabled fields or click Send Support.
            all.click();
        }
        const updates=[];
        for(const r of batch.rows){const live=selected.get(r.id);if(!live)throw Error('Brak wioski na aktualnej stronie: '+r.name);const tr=document.getElementById('call_village_'+r.id);const box=tr.querySelector('.troop-request-selector');if(!box?.checked)throw Error('Kliknij w grze All / Wybierz wszystkie. Brak zaznaczenia: '+r.name);for(const u of model.units){const n=r.send[u];if(!n)continue;const t=live.times[u];if((opts.before!=null||opts.after!=null)&&t==null)throw Error('Brak czasu jednostki: '+r.name);if((opts.before!=null&&now+t>opts.before)||(opts.after!=null&&now+t<opts.after))throw Error('Okno dotarcia się zmieniło. Wygeneruj plan ponownie.');const input=tr.querySelector(`input.call-unit-box-${u}`);if(!input||input.disabled||input.readOnly)throw Error('Pole nadal nieaktywne: '+r.name+' / '+LABEL[u]+'. Użyj natywnych opcji gry.');if(n>Math.max(0,live.counts[u]-opts.reserve[u])||n>Number(input.max||live.counts[u]))throw Error('Za mało wojsk: '+r.name+' / '+LABEL[u]);updates.push({input,n});}}
        // Replace active values in the visible native form, including unused villages.
        for(const input of current.form.querySelectorAll('input.call-unit-box')){
            if(input.disabled||!Number(input.value))continue;
            const id=input.closest('tr.call-village')?.id.replace('call_village_','');
            const unit=input.closest('td[data-unit]')?.dataset.unit;
            if(!(map.get(id)?.send[unit]>0)){
                if(input.readOnly)throw Error('Nie można wyczyścić nieedytowalnego pola.');
                updates.push({input,n:0});
            }
        }
        // All villages may stay selected; only positive planned units are entered.
        pending=batchIndex;try{savePlan();}catch(e){pending=null;throw e;}
        updates.forEach(({input,n})=>{if(Number(input.value)===n)return;input.value=String(n);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});
        renderPlan();msg(`Wpisano plan dla ${batch.rows.length} wiosek. Sprawdź formularz i samodzielnie użyj przycisku gry „Wysyłanie wsparcia”. Po wysłaniu uruchom skrót i potwierdź partię. Skrypt niczego nie wysłał.`);
    }
    function renderPlan(){
        output.replaceChildren();batchPicker=null;if(!plan?.batches?.length)return;
        output.append(el('p',`Partie potwierdzone: ${completed.length}/${plan.batches.length}. Cel: ${targetKey}.`,{class:'po-ok'}));
        if(completed.length===plan.batches.length){output.append(el('p','Plan zakończony według Twoich potwierdzeń.',{class:'po-ok'}));return;}
        if(pending!==null)batchIndex=pending;
        else if(completed.includes(batchIndex))batchIndex=plan.batches.findIndex((_,i)=>!completed.includes(i));
        if(plan.batches.length>1){const label=el('label','Partia: ',{class:'po-field'});batchPicker=el('select');plan.batches.forEach((b,i)=>batchPicker.append(el('option',`${i+1}. ${b.name} (${b.rows.length} wiosek)${completed.includes(i)?' — potwierdzona':''}`,{value:String(i)})));batchPicker.value=String(batchIndex);batchPicker.disabled=pending!==null;batchPicker.addEventListener('change',()=>{batchIndex=Number(batchPicker.value);renderBatch();});label.append(batchPicker);output.append(label);}
        output.append(el('div',null,{class:'po-batch'}));renderBatch();
    }
    function confirmPending(){
        if(pending===null)return;
        if(!confirm('Czy sprawdziłeś w grze, że ta partia rzeczywiście została wysłana?'))return;
        const old=pending,previous=completed.slice();completed.push(old);pending=null;batchIndex=plan.batches.findIndex((_,i)=>!completed.includes(i));if(batchIndex<0)batchIndex=old;
        try{savePlan();}catch(e){pending=old;completed=previous;batchIndex=old;throw e;}
        renderPlan();msg(completed.length===plan.batches.length?'Wszystkie partie potwierdzone.':'Potwierdzono partię. Użyj skrótu lub przycisku Wpisz plan, aby przygotować następną.');
    }
    button(actions,'Opracuj plan',()=>{
        if(plan&&completed.length<plan.batches.length&&!confirm('Zastąpić zapisany, niedokończony plan? Najpierw sprawdź, które partie zostały wysłane.'))return;
        model=readTable(document);const nextOpts=settings();const nextPlan=makePlan(model.rows,nextOpts);
        if(!nextPlan.batches.length){msg('Brak jednostek spełniających ustawienia. Poprzedni plan pozostaje bez zmian.',true);return;}
        const prev={plan,opts,batchIndex,pending,completed};opts=nextOpts;plan=nextPlan;batchIndex=0;pending=null;completed=[];
        try{savePlan();}catch(e){({plan,opts,batchIndex,pending,completed}=prev);throw e;}savePrefs();
        header.textContent=`Cel: ${targetKey} • Wioski na stronie: ${model.rows.length}`;
        const lack=Math.max(0,opts.deff-plan.deff),lackSpy=Math.max(0,opts.spy-plan.totals.spy);
        renderPlan();msg(`Deff: ${fmt(plan.deff)} / ${fmt(opts.deff)} | Zwiad: ${fmt(plan.totals.spy)} / ${fmt(opts.spy)} | Wioski: ${plan.selected.length} | Dostępne po filtrach: ${plan.eligible}${lack||lackSpy?' | Brakuje: '+fmt(lack)+' deffa, '+fmt(lackSpy)+' zwiadu':''}`,Boolean(lack||lackSpy));
    });
    button(actions,'Zapisz ustawienia',()=>{if(!savePrefs())throw Error('Nie udało się zapisać ustawień.');msg('Zapisano ustawienia.');});
    button(actions,'Usuń zapisany plan',()=>{if(!confirm('Usunąć zapisany plan? Nie zmienia to żadnych rozkazów w grze.'))return;clearPlan();msg('Usunięto zapisany plan.');});
    panel.poShortcut=()=>{try{if(pending!==null){confirmPending();return;}if(plan&&completed.length<plan.batches.length){if(completed.includes(batchIndex))batchIndex=plan.batches.findIndex((_,i)=>!completed.includes(i));applyBatch(plan.batches[batchIndex]);return;}msg('Ustaw parametry i opracuj plan.');}catch(e){msg(e.message,true);}};
    const restored=planKey()?storageGet(planKey()):null;
    if(restored?.schema===2&&restored.target===targetKey&&Array.isArray(restored.plan?.batches)&&restored.plan.batches.length&&restored.opts&&Array.isArray(restored.completed)){
        plan=restored.plan;opts=restored.opts;completed=restored.completed.filter((i,j,a)=>Number.isInteger(i)&&i>=0&&i<plan.batches.length&&a.indexOf(i)===j);pending=Number.isInteger(restored.pending)&&restored.pending>=0&&restored.pending<plan.batches.length&&!completed.includes(restored.pending)?restored.pending:null;batchIndex=Number.isInteger(restored.batchIndex)&&restored.batchIndex>=0&&restored.batchIndex<plan.batches.length?restored.batchIndex:0;
        renderPlan();msg('Przywrócono zapisany plan. '+(pending!==null?'Sprawdź wysłanie poprzedniej partii.':'Możesz kontynuować.'));
    }
    button(actions,'Zamknij',()=>panel.remove());
    model.form.before(panel);
})();

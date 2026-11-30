/* ═══════════════ CARTAS ═══════════════
   Una carta agrupa platos (escandallos finales) en secciones y calcula:
     · food cost de cada plato, de cada sección y de la carta entera
     · lista de TODOS los ingredientes (despiezando las elaboraciones)
     · lista de elaboraciones intermedias (bases, salsas…) usadas en la carta
   Estructura en Firebase (cartas/{id}):
     {nombre, restaurante, fcObj, notas,
      secciones:[{id,titulo,platos:[{escId,uds}]}], createdAt, updatedAt}
   `uds` (opcional) = raciones previstas del plato. Si se rellena, pondera el
   food cost y las cantidades de ingredientes; si está vacío cuenta como 1. */
let _cartaAllData={}, _cartaEditId=null, _cartaDraft=null, _cartaTab='platos', _cartaInit=false;

/* ── Cálculo ───────────────────────────────────────────────────────── */
function cartaDish(escId){
  const e=_escAllData[escId];
  if(!e) return null;
  const coste=escCosteTotal(e);
  const pvp=parseFloat(e.precioVenta)||0;            // con IVA
  const iva=parseFloat(e.iva); const ivaPct=isNaN(iva)?10:iva;
  const neto=pvp>0?pvp/(1+ivaPct/100):0;             // sin IVA (como en el editor de escandallos)
  return {id:escId,e,nombre:e.nombre||'',categoria:e.categoria||'',coste,pvp,neto,fc:neto>0?coste/neto*100:null};
}
function cartaUds(p){ const n=parseFloat(p&&p.uds); return n>0?n:1; }

function cartaCalc(c){
  // coste/neto: totales de "un plato de cada". cFc/cFcP: coste SOLO de platos con PVP,
  // para que un plato sin precio no infle el food cost (su PVP cuenta como 0).
  const out={secciones:[],coste:0,neto:0,pvp:0,costeP:0,netoP:0,cFc:0,cFcP:0,nPlatos:0,sinPvp:0,faltan:0};
  ((c&&c.secciones)||[]).forEach(s=>{
    const sec={s,platos:[],coste:0,neto:0,costeP:0,netoP:0,cFc:0,cFcP:0};
    (s.platos||[]).forEach(p=>{
      const d=cartaDish(p.escId);
      if(!d){ out.faltan++; sec.platos.push({p,d:null}); return; }
      const u=cartaUds(p);
      sec.platos.push({p,d,u});
      sec.coste+=d.coste; sec.neto+=d.neto;
      sec.costeP+=d.coste*u; sec.netoP+=d.neto*u;
      if(d.neto>0){ sec.cFc+=d.coste; sec.cFcP+=d.coste*u; }
      out.nPlatos++; if(!(d.pvp>0)) out.sinPvp++;
      out.pvp+=d.pvp;
    });
    sec.fc=sec.neto>0?sec.cFc/sec.neto*100:null;
    sec.fcP=sec.netoP>0?sec.cFcP/sec.netoP*100:null;
    out.coste+=sec.coste; out.neto+=sec.neto; out.costeP+=sec.costeP; out.netoP+=sec.netoP;
    out.cFc+=sec.cFc; out.cFcP+=sec.cFcP;
    out.secciones.push(sec);
  });
  out.fc=out.neto>0?out.cFc/out.neto*100:null;     // media simple (todos los platos pesan igual)
  out.fcP=out.netoP>0?out.cFcP/out.netoP*100:null; // ponderada por raciones previstas
  out.usaUds=((c&&c.secciones)||[]).some(s=>(s.platos||[]).some(p=>parseFloat(p.uds)>0));
  return out;
}

/* Despiece de ingredientes y elaboraciones de toda la carta.
   Cantidades expresadas para: raciones previstas de cada plato (1 si vacío). */
function cartaIngredientes(c){
  const ings=new Map(), elabs=new Map();
  function walk(esc,mult,dishName,depth){
    (esc.ingredientes||[]).forEach(ing=>{
      const q=(parseFloat(ing.cantidad)||0);
      if((ing.type==='subesc'||ing.type==='fracsubesc')&&ing.escId&&_escAllData[ing.escId]&&depth<5){
        const sub=_escAllData[ing.escId];
        const rend=parseFloat(sub.rendimiento)||1;
        // subesc: cantidad en unidades de rendimiento · fracsubesc: fracción de la tanda completa
        const fraccion=ing.type==='fracsubesc'?q:q/rend;
        const unidadesRend=fraccion*rend;
        const k=ing.escId;
        if(!elabs.has(k)) elabs.set(k,{id:k,nombre:sub.nombre||'(sin nombre)',unidad:sub.rendimientoUnidad||'rac.',qty:0,coste:0,platos:new Set()});
        const el=elabs.get(k);
        el.qty+=unidadesRend*mult;
        el.coste+=escCosteTotal(sub)*fraccion*mult;
        el.platos.add(dishName);
        walk(sub,mult*fraccion,dishName,depth+1);
        return;
      }
      // (si la elaboración vinculada se borró, la línea se trata como ingrediente libre)
      const merma=parseFloat(ing.merma)||0;
      const factor=merma>0&&merma<100?1/(1-merma/100):1;
      const nombre=ing.nombre||'(sin nombre)';
      const k=(ing.proveedorId&&ing.productoId)?ing.proveedorId+'|'+ing.productoId:'libre|'+nombre.toLowerCase().trim()+'|'+(ing.unidad||'');
      if(!ings.has(k)) ings.set(k,{nombre,proveedor:ing.proveedorNombre||'',unidad:ing.unidad||'',neta:0,bruta:0,coste:0,platos:new Set()});
      const it=ings.get(k);
      it.neta+=q*mult; it.bruta+=q*factor*mult;
      it.coste+=q*escLivePrice(ing,depth)*factor*(1+escIngIva(ing)/100)*mult;
      it.platos.add(dishName);
    });
  }
  ((c&&c.secciones)||[]).forEach(s=>(s.platos||[]).forEach(p=>{
    const e=_escAllData[p.escId]; if(!e) return;
    walk(e,cartaUds(p),e.nombre||'',0);
  }));
  const col=(a,b)=>a.localeCompare(b,'es');
  return {
    ings:[...ings.values()].sort((a,b)=>col(a.nombre,b.nombre)),
    elabs:[...elabs.values()].sort((a,b)=>col(a.nombre,b.nombre))
  };
}
function cartaFmtQty(q,unit){
  const u=String(unit||'').toLowerCase();
  const r=n=>String(Math.round(n*100)/100).replace('.',',');
  if(u==='kg'&&q<1) return r(q*1000)+' g';
  if(u==='l'&&q<1) return r(q*1000)+' ml';
  return r(q)+' '+(unit||'');
}
function cartaFcCls(fc,obj){ return fc===null?'':fc>obj+5?'esc-bad':fc>obj?'esc-warn':'esc-ok'; }
function cartaFcTxt(fc){ return fc===null?'—':fc.toFixed(1).replace('.',',')+'%'; }

/* ── HTML del modal (se inserta desde vEscandallos) ────────────────── */
function cartaModalHTML(){
  return `<div class="overlay" id="car-modal-ov" style="display:none" onclick="if(event.target===this)cartaCloseModal()">
    <div class="esc-modal-box" style="max-width:1040px">
      <div class="esc-modal-hd">
        <h3 id="car-modal-title">Nueva carta</h3>
        <button class="btn btn-ghost btn-sm" onclick="cartaCloseModal()">✕</button>
      </div>
      <div style="padding:0 24px 16px;overflow-y:auto">
        <div class="fg"><label>Nombre de la carta</label><input type="text" id="car-nombre" placeholder="Ej: Carta primavera" oninput="cartaField('nombre',this.value)"/></div>
        <div class="men-top-grid" style="grid-template-columns:repeat(3,1fr)">
          <div class="fg"><label>Local</label><select id="car-local" onchange="cartaField('restaurante',this.value)"><option value="global">Global (todos)</option>${cfg.users.map(u=>`<option value="${escAttr(u.restaurant)}">${escHtml(u.restaurant)}</option>`).join('')}</select></div>
          <div class="fg"><label>Food cost objetivo %</label><input type="number" id="car-fcobj" min="1" max="100" step="1" value="30" oninput="cartaField('fcObj',this.value)"/></div>
          <div class="fg"><label>Notas</label><input type="text" id="car-notas" placeholder="Temporada, observaciones…" oninput="cartaField('notas',this.value)"/></div>
        </div>
        <div id="car-kpis" style="margin:10px 0 14px"></div>
        <div class="tabs" style="margin-bottom:12px">
          <button class="tab" id="car-tab-platos" onclick="cartaSetTab('platos')">Platos y food cost</button>
          <button class="tab" id="car-tab-ings" onclick="cartaSetTab('ings')">Ingredientes y elaboraciones</button>
        </div>
        <div id="car-body"></div>
      </div>
      <div class="esc-modal-ft">
        <div style="display:flex;align-items:center;gap:12px">
          <button class="btn btn-no btn-sm" id="car-btn-del" style="display:none" onclick="cartaDelete()">Eliminar</button>
        </div>
        <div class="esc-modal-ft-r">
          <button class="btn btn-ghost btn-sm" onclick="cartaExportPDF()">PDF</button>
          <button class="btn btn-ghost btn-sm" onclick="cartaExportExcel()">Excel</button>
          <button class="btn btn-ghost btn-sm" onclick="cartaCloseModal()">Cancelar</button>
          <button class="btn btn-pri btn-sm" onclick="cartaSave()">Guardar carta</button>
        </div>
      </div>
    </div>
  </div>`;
}

/* ── Listado ───────────────────────────────────────────────────────── */
function cartaRender(){
  const grid=document.getElementById('car-grid');
  if(!grid) return;
  const txt=(document.getElementById('car-search')?.value||'').toLowerCase();
  const local=document.getElementById('car-local-filter')?.value||'';
  const entries=Object.entries(_cartaAllData).filter(([,c])=>c&&
    (!txt||(c.nombre||'').toLowerCase().includes(txt))&&(!local||c.restaurante===local||(c.restaurante||'global')==='global')
  ).sort((a,b)=>(a[1].nombre||'').localeCompare(b[1].nombre||'','es'));
  if(!entries.length){
    grid.innerHTML='<p style="color:var(--mut)">No hay cartas. Crea la primera con "+ Nueva carta".</p>';
    return;
  }
  grid.innerHTML=entries.map(([id,c0])=>{
    const c=cartaNormalize(c0);
    const k=cartaCalc(c), x=cartaIngredientes(c);
    const obj=parseFloat(c.fcObj)||30;
    const rest=c.restaurante||'global';
    const badge=rest==='global'
      ?`<span style="font-size:10px;background:#dbeafe;color:#1d4ed8;border-radius:10px;padding:1px 7px;font-weight:600">Global</span>`
      :`<span style="font-size:10px;background:#f3e8ff;color:#7c3aed;border-radius:10px;padding:1px 7px;font-weight:600">${escHtml(rest)}</span>`;
    const fc=k.usaUds?k.fcP:k.fc;
    const secs=k.secciones.map(s=>`<div class="men-course"><div class="men-course-title">${escHtml(s.s.titulo||'Sección')} <span class="men-tipo">${s.platos.length} platos · FC ${cartaFcTxt(k.usaUds?s.fcP:s.fc)}</span></div><div class="men-dish"><span class="men-dish-name">${s.platos.filter(p=>p.d).map(p=>escHtml(p.d.nombre)).join(' · ')||'—'}</span></div></div>`).join('');
    return `<div class="men-card" onclick="cartaOpenModal('${id}')">
      <div class="men-card-hd">
        <div>
          <div class="men-card-name">${escHtml(c.nombre||'Sin nombre')}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">${badge}${c.notas?`<span style="font-size:11px;color:var(--mut)">${escHtml(c.notas)}</span>`:''}</div>
        </div>
        <div class="esc-fc-ind ${cartaFcCls(fc,obj)||'esc-ok'}" style="position:relative;top:0;right:0;flex-shrink:0">${fc!==null?fc.toFixed(0)+'%':'—'}</div>
      </div>
      <div class="men-courses">${secs}</div>
      <div class="men-stats">
        <div class="men-stat"><div class="k">Platos</div><div class="v">${k.nPlatos}</div></div>
        <div class="men-stat"><div class="k">Food cost</div><div class="v">${cartaFcTxt(fc)}</div></div>
        <div class="men-stat"><div class="k">Ingredientes</div><div class="v">${x.ings.length}</div></div>
        <div class="men-stat"><div class="k">Elaboraciones</div><div class="v">${x.elabs.length}</div></div>
      </div>
    </div>`;
  }).join('');
}
function cartaNormalize(c){
  return {...c,secciones:Array.isArray(c.secciones)?c.secciones.map(s=>({...s,platos:Array.isArray(s.platos)?s.platos:[]})):[]};
}

/* ── Editor ────────────────────────────────────────────────────────── */
function cartaOpenModal(id=null){
  _cartaEditId=id;
  const src=id&&_cartaAllData[id]?cartaNormalize(_cartaAllData[id]):null;
  _cartaDraft=src?{
    nombre:src.nombre||'',restaurante:src.restaurante||'global',notas:src.notas||'',fcObj:parseFloat(src.fcObj)||30,
    secciones:JSON.parse(JSON.stringify(src.secciones))
  }:{nombre:'',restaurante:'global',notas:'',fcObj:30,secciones:[
    {id:uid(),titulo:'Entrantes',platos:[]},
    {id:uid(),titulo:'Principales',platos:[]},
    {id:uid(),titulo:'Postres',platos:[]}
  ]};
  _cartaTab='platos';
  document.getElementById('car-modal-title').textContent=id?'Editar carta':'Nueva carta';
  document.getElementById('car-btn-del').style.display=id?'':'none';
  document.getElementById('car-nombre').value=_cartaDraft.nombre;
  document.getElementById('car-local').value=_cartaDraft.restaurante;
  document.getElementById('car-fcobj').value=_cartaDraft.fcObj;
  document.getElementById('car-notas').value=_cartaDraft.notas;
  cartaRenderAll();
  document.getElementById('car-modal-ov').style.display='flex';
}
function cartaCloseModal(){
  document.getElementById('car-modal-ov').style.display='none';
  _cartaEditId=null; _cartaDraft=null;
}
function cartaField(k,v){
  if(!_cartaDraft) return;
  if(k==='fcObj') _cartaDraft.fcObj=parseFloat(v)||30; else _cartaDraft[k]=v;
  if(k==='fcObj') cartaRenderAll();
}
function cartaSetTab(t){ _cartaTab=t; cartaRenderAll(); }
function cartaAddSeccion(titulo){
  _cartaDraft.secciones.push({id:uid(),titulo:titulo||'',platos:[]});
  cartaRenderAll();
}
function cartaDelSeccion(si){
  const s=_cartaDraft.secciones[si];
  if(s&&s.platos.length&&!confirm('Esta sección tiene platos. ¿Eliminarla?')) return;
  _cartaDraft.secciones.splice(si,1); cartaRenderAll();
}
function cartaMoveSeccion(si,d){
  const a=_cartaDraft.secciones,j=si+d;
  if(j<0||j>=a.length) return;
  [a[si],a[j]]=[a[j],a[si]]; cartaRenderAll();
}
function cartaSetTitulo(si,v){ const s=_cartaDraft.secciones[si]; if(s) s.titulo=v; }
function cartaSetUds(si,pi,v){
  const p=_cartaDraft.secciones[si]?.platos?.[pi]; if(!p) return;
  const n=parseFloat(v); p.uds=n>0?n:null;
  cartaRenderAll();
}
function cartaDelPlato(si,pi){ _cartaDraft.secciones[si].platos.splice(pi,1); cartaRenderAll(); }
function cartaAddPlato(si,escId){
  const s=_cartaDraft.secciones[si]; if(!s) return;
  if(_cartaDraft.secciones.some(x=>x.platos.some(p=>p.escId===escId))) return;
  s.platos.push({escId,uds:null});
  cartaRenderAll();
  document.getElementById('car-q-'+si)?.focus();
}
function cartaDishSearch(si,q){
  const dd=document.getElementById('car-dd-'+si); if(!dd) return;
  const toks=escNorm(q).split(' ').filter(Boolean);
  const used=new Set(_cartaDraft.secciones.flatMap(s=>s.platos.map(p=>p.escId)));
  const list=Object.entries(_escAllData).filter(([id,e])=>e&&e.nombre&&(e.tipo||'final')!=='intermedia'&&!used.has(id)
    &&toks.every(t=>escNorm(e.nombre+' '+(e.categoria||'')).includes(t)))
    .sort((a,b)=>a[1].nombre.localeCompare(b[1].nombre,'es')).slice(0,14);
  if(!list.length){ dd.innerHTML='<div class="pk-hint">Sin resultados (solo aparecen elaboraciones finales no usadas ya en la carta)</div>'; dd.style.display='block'; return; }
  dd.innerHTML=list.map(([id,e])=>`<div class="pk-row" onmousedown="cartaAddPlato(${si},'${id}')"><span class="pk-name">${escHtml(e.nombre)}</span><span class="pk-chip">${escHtml(e.categoria||'')}</span><span class="pk-price">${escFmt(escCosteTotal(e))}</span></div>`).join('');
  dd.style.display='block';
}
function cartaDishBlur(si){
  setTimeout(()=>{
    if(document.activeElement&&document.activeElement.id==='car-q-'+si) return;
    const dd=document.getElementById('car-dd-'+si); if(dd) dd.style.display='none';
  },160);
}

function cartaRenderAll(){
  if(!_cartaDraft) return;
  document.getElementById('car-tab-platos')?.classList.toggle('act',_cartaTab==='platos');
  document.getElementById('car-tab-ings')?.classList.toggle('act',_cartaTab==='ings');
  const k=cartaCalc(_cartaDraft), obj=parseFloat(_cartaDraft.fcObj)||30;
  const fc=k.usaUds?k.fcP:k.fc;
  const x=cartaIngredientes(_cartaDraft);
  const kpi=(l,v,cls)=>`<div class="men-stat"><div class="k">${l}</div><div class="v ${cls||''}">${v}</div></div>`;
  const kp=document.getElementById('car-kpis');
  if(kp) kp.innerHTML=`<div class="men-stats">`
    +kpi('Food cost carta'+(k.usaUds?' (ponderado)':''),cartaFcTxt(fc),cartaFcCls(fc,obj)==='esc-bad'?'fc-bad':cartaFcCls(fc,obj)==='esc-warn'?'fc-warn':'fc-ok')
    +kpi('Objetivo',obj+'%')
    +kpi('Platos',k.nPlatos)
    +kpi('Ingredientes / elaboraciones',x.ings.length+' / '+x.elabs.length)
    +`</div>`
    +(k.sinPvp?`<div class="men-warn" style="margin-top:6px">${k.sinPvp} plato${k.sinPvp>1?'s':''} sin PVP: no cuenta${k.sinPvp>1?'n':''} en el food cost de la carta.</div>`:'')
    +(k.faltan?`<div class="men-warn" style="margin-top:6px">${k.faltan} plato${k.faltan>1?'s':''} eliminado${k.faltan>1?'s':''} de Escandallos. Quítalo${k.faltan>1?'s':''} de la carta.</div>`:'');
  const body=document.getElementById('car-body'); if(!body) return;
  if(_cartaTab==='ings'){ body.innerHTML=cartaIngsHTML(x,k); return; }
  body.innerHTML=k.secciones.map((sec,si)=>{
    const rows=sec.platos.map(({p,d,u},pi)=>{
      if(!d) return `<div class="men-opt missing"><span class="men-opt-name">⚠ Plato eliminado</span><button class="btn btn-ghost btn-xs" onclick="cartaDelPlato(${si},${pi})">✕</button></div>`;
      const cls=cartaFcCls(d.fc,obj);
      return `<div class="men-opt">
        <span class="men-opt-name">${escHtml(d.nombre)}</span>
        <span class="pk-chip">${escHtml(d.categoria)}</span>
        <span class="pk-mut" title="Coste">${escFmt(d.coste)}</span>
        <span class="pk-mut" title="PVP con IVA">${d.pvp>0?escFmt(d.pvp):'sin PVP'}</span>
        <strong class="${cls==='esc-bad'?'fc-bad':cls==='esc-warn'?'fc-warn':cls==='esc-ok'?'fc-ok':''}" style="min-width:48px;text-align:right" title="Food cost">${cartaFcTxt(d.fc)}</strong>
        <input type="number" class="men-peso" min="0" step="1" value="${parseFloat(p.uds)>0?p.uds:''}" placeholder="uds" title="Raciones previstas (opcional): pondera el food cost y las cantidades de ingredientes" onchange="cartaSetUds(${si},${pi},this.value)"/>
        <button class="btn btn-ghost btn-xs" onclick="cartaDelPlato(${si},${pi})">✕</button>
      </div>`;
    }).join('');
    return `<div class="men-bloque">
      <div class="men-bloque-hd">
        <input type="text" value="${escAttr(sec.s.titulo||'')}" placeholder="Nombre de la sección (Entrantes, Postres…)" oninput="cartaSetTitulo(${si},this.value)" class="men-bloque-titulo"/>
        <span class="pk-mut" style="font-size:12px">FC sección <strong>${cartaFcTxt(k.usaUds?sec.fcP:sec.fc)}</strong> · coste medio ${sec.platos.some(p=>p.d)?escFmt(sec.coste/sec.platos.filter(p=>p.d).length):'—'}</span>
        <button class="btn btn-ghost btn-xs" onclick="cartaMoveSeccion(${si},-1)" title="Subir">↑</button>
        <button class="btn btn-ghost btn-xs" onclick="cartaMoveSeccion(${si},1)" title="Bajar">↓</button>
        <button class="btn btn-ghost btn-xs" onclick="cartaDelSeccion(${si})" title="Eliminar sección" style="color:#dc2626">✕</button>
      </div>
      ${rows||'<div class="pk-mut" style="font-size:12px;padding:6px 0">Sin platos todavía</div>'}
      <div class="pk-wrap" style="margin-top:6px">
        <input type="text" id="car-q-${si}" class="pk-input" autocomplete="off" placeholder="+ Añadir plato (escribe para buscar)…" oninput="cartaDishSearch(${si},this.value)" onfocus="cartaDishSearch(${si},this.value)" onblur="cartaDishBlur(${si})"/>
        <div id="car-dd-${si}" class="pk-dd" style="display:none"></div>
      </div>
    </div>`;
  }).join('')
  +`<div class="men-presets">
      <span class="pk-mut" style="font-size:12px">Añadir sección:</span>
      ${['Entrantes','Principales','Carnes','Pescados','Postres','Bebidas'].map(t=>`<button class="btn btn-ghost btn-sm" onclick="cartaAddSeccion('${t}')">+ ${t}</button>`).join('')}
      <button class="btn btn-ghost btn-sm" onclick="cartaAddSeccion('')">+ Otra</button>
    </div>`
  +`<div class="men-resumen" style="margin-top:14px">`
  +[
    ['Coste total de un plato de cada'+(k.usaUds?' (según raciones)':''),escFmt(k.usaUds?k.costeP:k.coste)],
    ['PVP sin IVA de un plato de cada'+(k.usaUds?' (según raciones)':''),escFmt(k.usaUds?k.netoP:k.neto)],
    ['Food cost medio simple (todos los platos pesan igual)',cartaFcTxt(k.fc)],
    ...(k.usaUds?[['Food cost ponderado por raciones',cartaFcTxt(k.fcP)]]:[]),
    ['Food cost objetivo',obj+'%']
  ].map(([a,b])=>`<div class="men-sum-r"><span>${a}</span><strong>${b}</strong></div>`).join('')
  +`</div>`;
}

function cartaIngsHTML(x,k){
  const uds=k.usaUds?'las raciones previstas de cada plato (1 si no se indicó)':'1 ración de cada plato';
  const th='padding:6px 8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:var(--mut);border-bottom:2px solid var(--brd)';
  const td='padding:6px 8px;font-size:12px;border-bottom:1px solid var(--brd);vertical-align:top';
  const dishes=set=>[...set].sort((a,b)=>a.localeCompare(b,'es')).map(escHtml).join(', ');
  const elabTbl=x.elabs.length?`<table style="width:100%;border-collapse:collapse;margin-bottom:18px">
      <tr><th style="${th}">Elaboración</th><th style="${th};text-align:right">Cantidad</th><th style="${th};text-align:right">Coste</th><th style="${th}">Usada en</th></tr>
      ${x.elabs.map(e=>`<tr><td style="${td};font-weight:600">${escHtml(e.nombre)}</td><td style="${td};text-align:right;white-space:nowrap">${cartaFmtQty(e.qty,e.unidad)}</td><td style="${td};text-align:right;white-space:nowrap">${escFmt(e.coste)}</td><td style="${td};color:var(--mut)">${dishes(e.platos)}</td></tr>`).join('')}
    </table>`:'<p class="pk-mut" style="font-size:12px;margin-bottom:18px">Ningún plato de la carta usa elaboraciones intermedias.</p>';
  const ingTbl=x.ings.length?`<table style="width:100%;border-collapse:collapse">
      <tr><th style="${th}">Ingrediente</th><th style="${th}">Proveedor</th><th style="${th};text-align:right">Cant. neta</th><th style="${th};text-align:right">Con merma</th><th style="${th};text-align:right">Coste</th><th style="${th}">Platos</th></tr>
      ${x.ings.map(i=>`<tr><td style="${td};font-weight:600">${escHtml(i.nombre)}</td><td style="${td};color:var(--mut)">${escHtml(i.proveedor)||'—'}</td><td style="${td};text-align:right;white-space:nowrap">${cartaFmtQty(i.neta,i.unidad)}</td><td style="${td};text-align:right;white-space:nowrap">${cartaFmtQty(i.bruta,i.unidad)}</td><td style="${td};text-align:right;white-space:nowrap">${escFmt(i.coste)}</td><td style="${td};color:var(--mut)">${dishes(i.platos)}</td></tr>`).join('')}
    </table>`:'<p class="pk-mut" style="font-size:12px">Añade platos a la carta para ver sus ingredientes.</p>';
  return `<div class="pk-mut" style="font-size:12px;margin-bottom:10px">Cantidades calculadas para ${uds}. Las elaboraciones se despiezan hasta sus ingredientes base, así que el listado de ingredientes ya las incluye.</div>
    <div style="font-weight:700;font-size:13px;color:var(--pri);margin-bottom:6px">Elaboraciones (${x.elabs.length})</div>
    ${elabTbl}
    <div style="font-weight:700;font-size:13px;color:var(--pri);margin-bottom:6px">Ingredientes (${x.ings.length})</div>
    ${ingTbl}`;
}

/* ── Guardar / eliminar ────────────────────────────────────────────── */
function cartaSave(){
  if(!fbDb){toast('Sin conexión Firebase','#dc2626');return;}
  if(!_cartaDraft) return;
  const d=_cartaDraft;
  const nombre=(d.nombre||'').trim();
  if(!nombre){toast('Escribe el nombre de la carta','#dc2626');return;}
  const data={
    nombre,restaurante:d.restaurante||'global',notas:(d.notas||'').trim(),fcObj:parseFloat(d.fcObj)||30,
    secciones:d.secciones.map(s=>({
      id:s.id||uid(),titulo:(s.titulo||'').trim()||'Sección',
      platos:(s.platos||[]).filter(p=>p.escId).map(p=>({escId:p.escId,uds:parseFloat(p.uds)>0?parseFloat(p.uds):null}))
    })),
    updatedAt:Date.now()
  };
  const ref=_cartaEditId?fbDb.ref('cartas/'+_cartaEditId):fbDb.ref('cartas').push();
  data.createdAt=(_cartaEditId&&_cartaAllData[_cartaEditId]?.createdAt)||Date.now();
  ref.set(data).then(()=>{cartaCloseModal();toast('Carta guardada','#16a34a');}).catch(e=>toast('Error: '+e.message,'#dc2626'));
}
function cartaDelete(){
  if(!_cartaEditId||!confirm('¿Eliminar esta carta?')) return;
  fbDb.ref('cartas/'+_cartaEditId).remove().then(()=>{cartaCloseModal();toast('Carta eliminada','#888');});
}

/* ── Exportar ──────────────────────────────────────────────────────── */
function cartaExportPDF(){
  if(!_cartaDraft) return;
  const d=_cartaDraft, k=cartaCalc(d), x=cartaIngredientes(d), obj=parseFloat(d.fcObj)||30;
  if(!k.nPlatos){toast('Añade platos antes de exportar','#dc2626');return;}
  const fc=k.usaUds?k.fcP:k.fc;
  const td='padding:4px 8px;font-size:12px;border-bottom:1px solid #e5e7eb';
  const secs=k.secciones.map(s=>`<tr style="background:#f0f4ff"><td colspan="5" style="padding:7px 8px;font-weight:700;font-size:13px">${escHtml(s.s.titulo||'Sección')} <span style="font-weight:400;color:#888;font-size:11px">FC ${cartaFcTxt(k.usaUds?s.fcP:s.fc)}</span></td></tr>`
    +s.platos.filter(p=>p.d).map(({d:p,u})=>`<tr><td style="${td}">${escHtml(p.nombre)}${u!==1?` <em>(${u} uds)</em>`:''}</td><td style="${td};text-align:right">${escFmt(p.coste)}</td><td style="${td};text-align:right">${p.pvp>0?escFmt(p.pvp):'—'}</td><td style="${td};text-align:right"><strong>${cartaFcTxt(p.fc)}</strong></td><td style="${td}"></td></tr>`).join('')).join('');
  const el=x.elabs.map(e=>`<tr><td style="${td}">${escHtml(e.nombre)}</td><td style="${td};text-align:right">${cartaFmtQty(e.qty,e.unidad)}</td><td style="${td};text-align:right">${escFmt(e.coste)}</td><td style="${td}">${[...e.platos].map(escHtml).join(', ')}</td></tr>`).join('');
  const ig=x.ings.map(i=>`<tr><td style="${td}">${escHtml(i.nombre)}</td><td style="${td}">${escHtml(i.proveedor)}</td><td style="${td};text-align:right">${cartaFmtQty(i.neta,i.unidad)}</td><td style="${td};text-align:right">${cartaFmtQty(i.bruta,i.unidad)}</td><td style="${td};text-align:right">${escFmt(i.coste)}</td></tr>`).join('');
  const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(d.nombre||'Carta')}</title>
  <style>body{font-family:Arial,sans-serif;padding:28px;color:#111;max-width:900px;margin:0 auto}h1{font-size:24px;margin-bottom:2px;color:#1a1a2e}h2{font-size:15px;margin:22px 0 6px;color:#1a1a2e}.meta{color:#666;font-size:13px;margin-bottom:16px}table{width:100%;border-collapse:collapse}th{text-align:left;font-size:11px;text-transform:uppercase;color:#666;padding:4px 8px;border-bottom:2px solid #ccc}@media print{body{padding:10px}}</style></head><body>
  <h1>📋 ${escHtml(d.nombre||'Carta')}</h1>
  <div class="meta">${d.restaurante&&d.restaurante!=='global'?escHtml(d.restaurante)+' · ':''}${k.nPlatos} platos · Food cost carta <strong>${cartaFcTxt(fc)}</strong> (objetivo ${obj}%) · ${new Date().toLocaleDateString('es-ES')}</div>
  <h2>Platos</h2><table><tr><th>Plato</th><th style="text-align:right">Coste</th><th style="text-align:right">PVP</th><th style="text-align:right">FC</th><th></th></tr>${secs}</table>
  <h2>Elaboraciones (${x.elabs.length})</h2><table><tr><th>Elaboración</th><th style="text-align:right">Cantidad</th><th style="text-align:right">Coste</th><th>Usada en</th></tr>${el||'<tr><td style="padding:6px 8px;color:#888">Ninguna</td></tr>'}</table>
  <h2>Ingredientes (${x.ings.length})</h2><table><tr><th>Ingrediente</th><th>Proveedor</th><th style="text-align:right">Cant. neta</th><th style="text-align:right">Con merma</th><th style="text-align:right">Coste</th></tr>${ig}</table>
  <p style="font-size:11px;color:#888;margin-top:14px">Cantidades para ${k.usaUds?'las raciones previstas de cada plato':'1 ración de cada plato'}.</p>
  <script>window.onload=()=>{window.print()}<\/script></body></html>`;
  const w=window.open('','_blank');
  if(w){w.document.write(html);w.document.close();}
  else toast('Activa los popups para exportar el PDF','#d97706',4000);
}
function cartaExportExcel(){
  if(typeof XLSX==='undefined'){toast('Librería Excel no disponible','#dc2626');return;}
  if(!_cartaDraft) return;
  const d=_cartaDraft, k=cartaCalc(d), x=cartaIngredientes(d);
  if(!k.nPlatos){toast('Añade platos antes de exportar','#dc2626');return;}
  const num=n=>Math.round((n||0)*100)/100;
  const platos=[['Sección','Plato','Coste','PVP (con IVA)','PVP (sin IVA)','Food cost %','Raciones previstas']];
  k.secciones.forEach(s=>s.platos.filter(p=>p.d).forEach(({d:p,p:raw})=>platos.push([s.s.titulo||'',p.nombre,num(p.coste),num(p.pvp),num(p.neto),p.fc===null?'':num(p.fc),parseFloat(raw.uds)>0?raw.uds:''])));
  platos.push([],['Food cost carta',(k.usaUds?k.fcP:k.fc)===null?'':num(k.usaUds?k.fcP:k.fc)]);
  const elab=[['Elaboración','Cantidad','Unidad','Coste','Usada en'],...x.elabs.map(e=>[e.nombre,num(e.qty),e.unidad,num(e.coste),[...e.platos].join(', ')])];
  const ing=[['Ingrediente','Proveedor','Unidad','Cantidad neta','Cantidad con merma','Coste','Platos'],...x.ings.map(i=>[i.nombre,i.proveedor,i.unidad,Math.round(i.neta*10000)/10000,Math.round(i.bruta*10000)/10000,num(i.coste),[...i.platos].join(', ')])];
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(platos),'Carta');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(elab),'Elaboraciones');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(ing),'Ingredientes');
  XLSX.writeFile(wb,'carta-'+((d.nombre||'carta').replace(/[^\w\-]+/g,'_'))+'.xlsx');
}

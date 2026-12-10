/* ═══════════════ RESERVAS (agenda de grupos con menú) ═══════════════
   Cada reserva tiene fecha, hora, cliente, comensales y un MENÚ asignado.
   De cada bloque del menú se eligen los platos CONCRETOS que tomará el grupo
   (p. ej. 2 primeros a compartir y 2 segundos a escoger de los 5 que ofrece
   el menú). En los bloques "a escoger" se puede indicar cuántos comensales
   piden cada plato, para que cocina sepa cuántas raciones preparar.
   Estructura en Firebase (reservas/{id}):
     {fecha:'YYYY-MM-DD', hora:'HH:MM', cliente, telefono, personas, restaurante,
      estado:'pendiente'|'confirmada'|'cancelada', notas, menuId, menuNombre, precio,
      seleccion:[{bloqueId,titulo,tipo,porCada,platos:[{escId,nombre,cant}]}],
      createdAt, updatedAt}
   `seleccion` guarda nombres y estructura del menú en el momento de reservar,
   para que la reserva se siga leyendo aunque luego cambie o se borre el menú. */
let _resAllData={}, _resInit=false, _resEditId=null, _resDraft=null;
let _resWeekStart=null;   // lunes de la semana visible (Date)
let _resView='semana';    // 'semana' | 'lista'
const RES_ESTADOS={
  pendiente:{l:'Pendiente',bg:'#fef3c7',c:'#92400e'},
  confirmada:{l:'Confirmada',bg:'#dcfce7',c:'#166534'},
  cancelada:{l:'Cancelada',bg:'#fee2e2',c:'#991b1b'}
};
const RES_DIAS=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];

/* ── Fechas ────────────────────────────────────────────────────────── */
function resISO(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function resParse(s){ const [y,m,d]=(s||'').split('-').map(Number); return new Date(y||1970,(m||1)-1,d||1); }
function resMonday(d){ const x=new Date(d.getFullYear(),d.getMonth(),d.getDate()); const wd=(x.getDay()+6)%7; x.setDate(x.getDate()-wd); return x; }
function resAddDays(d,n){ const x=new Date(d); x.setDate(x.getDate()+n); return x; }
function resFechaLarga(s){ const t=resParse(s).toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'}); return t.charAt(0).toUpperCase()+t.slice(1); }

/* ── Selección de platos a partir del menú ─────────────────────────── */
// Construye la selección de una reserva para un menú. Si ya había selección
// (editar reserva), conserva lo elegido en los bloques que siguen existiendo.
function resBuildSeleccion(menuId,prev){
  const m=menNormalize(_menAllData[menuId]);
  if(!m) return [];
  const prevMap={};
  (prev||[]).forEach(b=>{ prevMap[b.bloqueId]=b; });
  return (m.bloques||[]).map(b=>{
    const old=prevMap[b.id];
    const platos=old?(old.platos||[]).filter(p=>(b.opciones||[]).some(o=>o.escId===p.escId)).map(p=>({...p})):[];
    return {bloqueId:b.id,titulo:b.titulo||'',tipo:b.tipo||'fijo',porCada:parseInt(b.porCada)||4,platos};
  });
}
// Opciones disponibles de un bloque (según el menú actual)
function resOpcionesBloque(menuId,bloqueId){
  const m=menNormalize(_menAllData[menuId]);
  const b=m&&(m.bloques||[]).find(x=>x.id===bloqueId);
  return b?(b.opciones||[]).filter(o=>_escAllData[o.escId]).map(o=>o.escId):[];
}

/* Raciones por plato y coste estimado de una reserva.
   fijo      → N raciones de cada plato elegido
   compartir → ceil(N / porCada) tandas de cada plato elegido
   escoger   → las cantidades indicadas; los comensales sin asignar se
               reparten a partes iguales entre los platos elegidos */
function resCalc(r){
  const N=Math.max(1,parseInt(r&&r.personas)||1);
  const out={N,bloques:[],coste:0,avisos:[]};
  ((r&&r.seleccion)||[]).forEach(b=>{
    const platos=(b.platos||[]).map(p=>{
      const e=_escAllData[p.escId];
      return {...p,nombre:e?e.nombre:(p.nombre||'Plato eliminado'),coste:e?escCosteTotal(e):0,existe:!!e};
    });
    const bl={b,platos:[],coste:0,info:'',asignados:0};
    if(!platos.length){
      out.avisos.push(`«${b.titulo||'Bloque'}»: sin platos elegidos`);
    } else if(b.tipo==='compartir'){
      const k=Math.max(1,parseInt(b.porCada)||4), t=Math.ceil(N/k);
      bl.platos=platos.map(p=>({...p,rac:t}));
      bl.info=`${t} ${t===1?'tanda':'tandas'} (1 cada ${k})`;
    } else if(b.tipo==='escoger'){
      const asig=platos.reduce((s,p)=>s+(parseInt(p.cant)||0),0);
      const resto=Math.max(0,N-asig);
      bl.asignados=asig;
      bl.platos=platos.map(p=>({...p,rac:(parseInt(p.cant)||0)+(resto?resto/platos.length:0)}));
      if(asig>N) out.avisos.push(`«${b.titulo||'Bloque'}»: hay ${asig} platos asignados para ${N} comensales`);
      else if(asig<N&&asig>0) out.avisos.push(`«${b.titulo||'Bloque'}»: faltan ${N-asig} comensales por asignar`);
      bl.info=asig?`${asig}/${N} asignados`:'reparto a partes iguales';
    } else {
      bl.platos=platos.map(p=>({...p,rac:N}));
      bl.info='× '+N+' comensales';
    }
    bl.coste=bl.platos.reduce((s,p)=>s+p.rac*p.coste,0);
    out.coste+=bl.coste;
    out.bloques.push(bl);
  });
  out.costePP=out.coste/N;
  const precio=parseFloat(r&&r.precio)||0;
  out.ingreso=precio*N;
  out.fc=precio>0?out.costePP/precio*100:null;
  return out;
}
function resFmtRac(n){ return Number.isInteger(n)?String(n):n.toFixed(1).replace('.',','); }

/* ── Vista (pestaña dentro de Escandallos) ─────────────────────────── */
function resTabHTML(){
  return `
  <div class="esc-filtros res-toolbar">
    <div class="res-nav">
      <button class="btn btn-ghost btn-sm" onclick="resMoveWeek(-1)" title="Semana anterior">◀</button>
      <button class="btn btn-ghost btn-sm" onclick="resMoveWeek(0)">Hoy</button>
      <button class="btn btn-ghost btn-sm" onclick="resMoveWeek(1)" title="Semana siguiente">▶</button>
      <span id="res-rango" class="res-rango"></span>
    </div>
    <select id="res-local-filter" onchange="resRender()"><option value="">Todos los locales</option>${cfg.users.map(u=>`<option value="${escAttr(u.restaurant)}">${escHtml(u.restaurant)}</option>`).join('')}</select>
    <input type="text" id="res-search" placeholder="Buscar cliente o teléfono..." oninput="resRender()"/>
    <label class="res-chk"><input type="checkbox" id="res-ver-canc" onchange="resRender()"/> Ver canceladas</label>
    <button class="btn btn-ghost btn-sm" onclick="document.getElementById('res-import-input').click()" title="Importar reservas desde un archivo JSON">⬆ Importar</button>
    <input type="file" id="res-import-input" accept=".json,application/json" style="display:none" onchange="resImportFile(this)">
    <div class="men-segs">
      <button type="button" class="men-seg ${_resView==='semana'?'act':''}" onclick="resSetView('semana')">📅 Semana</button>
      <button type="button" class="men-seg ${_resView==='lista'?'act':''}" onclick="resSetView('lista')">☰ Próximas</button>
    </div>
  </div>
  <div id="res-wrap"><p style="color:var(--mut)">Cargando...</p></div>`;
}
function resSetView(v){ _resView=v; renderAdminContent(); }
function resMoveWeek(d){
  if(!_resWeekStart||d===0) _resWeekStart=resMonday(new Date());
  if(d) _resWeekStart=resAddDays(_resWeekStart,7*d);
  resRender();
}
function resFiltradas(){
  const txt=escNorm(document.getElementById('res-search')?.value||'');
  const local=document.getElementById('res-local-filter')?.value||'';
  const canc=!!document.getElementById('res-ver-canc')?.checked;
  return Object.entries(_resAllData).filter(([,r])=>r&&r.fecha
    &&(canc||r.estado!=='cancelada')
    &&(!local||r.restaurante===local)
    &&(!txt||escNorm((r.cliente||'')+' '+(r.telefono||'')+' '+(r.menuNombre||'')).includes(txt))
  ).sort((a,b)=>(a[1].fecha+(a[1].hora||'')).localeCompare(b[1].fecha+(b[1].hora||'')));
}
function resCardHTML(id,r,compact){
  const st=RES_ESTADOS[r.estado]||RES_ESTADOS.pendiente;
  const sel=(r.seleccion||[]).map(b=>{
    const ps=(b.platos||[]).map(p=>{
      const n=_escAllData[p.escId]?.nombre||p.nombre||'?';
      return escHtml(n)+(b.tipo==='escoger'&&parseInt(p.cant)>0?` <b>×${parseInt(p.cant)}</b>`:'');
    }).join(', ');
    return ps?`<div class="res-sel"><span>${escHtml(b.titulo||'')}:</span> ${ps}</div>`:'';
  }).join('');
  return `<div class="res-card${r.estado==='cancelada'?' canc':''}" style="border-left-color:${st.c}" onclick="resOpenModal('${id}')">
    <div class="res-card-hd"><strong>${escHtml(r.hora||'--:--')}</strong> <span class="res-pax">👥 ${parseInt(r.personas)||0}</span>
      <span class="res-st" style="background:${st.bg};color:${st.c}">${st.l}</span></div>
    <div class="res-cli">${escHtml(r.cliente||'Sin nombre')}</div>
    <div class="res-meta">${escHtml(r.menuNombre||'A la carta')}${r.restaurante?' · '+escHtml(r.restaurante):''}</div>
    ${compact?'':sel}
  </div>`;
}
function resRender(){
  const wrap=document.getElementById('res-wrap');
  if(!wrap) return;
  if(!_resWeekStart) _resWeekStart=resMonday(new Date());
  const list=resFiltradas();
  const rango=document.getElementById('res-rango');
  if(_resView==='lista'){
    if(rango) rango.textContent='';
    const hoy=resISO(new Date());
    const prox=list.filter(([,r])=>r.fecha>=hoy);
    if(!prox.length){ wrap.innerHTML='<p style="color:var(--mut)">No hay reservas próximas. Crea una con "+ Nueva reserva".</p>'; return; }
    const byDay={};
    prox.forEach(([id,r])=>{ (byDay[r.fecha]=byDay[r.fecha]||[]).push([id,r]); });
    wrap.innerHTML=Object.entries(byDay).map(([f,rs])=>`
      <div class="res-lday">
        <div class="res-lday-hd"><span>${escHtml(resFechaLarga(f))}</span>
          <span class="pk-mut">${rs.reduce((s,[,r])=>s+(r.estado==='cancelada'?0:parseInt(r.personas)||0),0)} comensales</span>
          <button class="btn btn-ghost btn-xs" onclick="resHojaCocina('${f}')">🧑‍🍳 Hoja de cocina</button></div>
        <div class="res-lday-list">${rs.map(([id,r])=>resCardHTML(id,r,false)).join('')}</div>
      </div>`).join('');
    return;
  }
  const dias=[...Array(7)].map((_,i)=>resAddDays(_resWeekStart,i));
  if(rango){
    const a=dias[0], b=dias[6];
    rango.textContent=a.toLocaleDateString('es-ES',{day:'numeric',month:'short'})+' – '+b.toLocaleDateString('es-ES',{day:'numeric',month:'short',year:'numeric'});
  }
  const hoy=resISO(new Date());
  wrap.innerHTML=`<div class="res-week">${dias.map((d,i)=>{
    const f=resISO(d);
    const rs=list.filter(([,r])=>r.fecha===f);
    const pax=rs.reduce((s,[,r])=>s+(r.estado==='cancelada'?0:parseInt(r.personas)||0),0);
    return `<div class="res-day${f===hoy?' hoy':''}">
      <div class="res-day-hd">
        <div><div class="res-dn">${RES_DIAS[i]} ${d.getDate()}</div>${pax?`<div class="pk-mut" style="font-size:11px">${pax} pax</div>`:''}</div>
        <div style="display:flex;gap:2px">
          ${rs.length?`<button class="btn btn-ghost btn-xs" title="Hoja de cocina del día" onclick="resHojaCocina('${f}')">🧑‍🍳</button>`:''}
          <button class="btn btn-ghost btn-xs" title="Nueva reserva este día" onclick="resOpenModal(null,'${f}')">+</button>
        </div>
      </div>
      ${rs.map(([id,r])=>resCardHTML(id,r,true)).join('')||'<div class="res-empty">—</div>'}
    </div>`;
  }).join('')}</div>`;
}

/* ── Modal ─────────────────────────────────────────────────────────── */
function resModalHTML(){
  return `<div class="overlay" id="res-modal-ov" style="display:none" onclick="if(event.target===this)resCloseModal()">
    <div class="esc-modal-box" style="max-width:900px">
      <div class="esc-modal-hd">
        <h3 id="res-modal-title">Nueva reserva</h3>
        <button class="btn btn-ghost btn-sm" onclick="resCloseModal()">✕</button>
      </div>
      <div style="padding:0 24px 16px;overflow-y:auto">
        <div class="men-top-grid">
          <div class="fg"><label>Fecha</label><input type="date" id="res-fecha" onchange="resField('fecha',this.value)"/></div>
          <div class="fg"><label>Hora</label><input type="time" id="res-hora" onchange="resField('hora',this.value)"/></div>
          <div class="fg"><label>Comensales</label><input type="number" id="res-personas" min="1" step="1" oninput="resField('personas',this.value)"/></div>
          <div class="fg"><label>Estado</label><select id="res-estado" onchange="resField('estado',this.value)">${Object.entries(RES_ESTADOS).map(([k,v])=>`<option value="${k}">${v.l}</option>`).join('')}</select></div>
        </div>
        <div class="men-top-grid">
          <div class="fg" style="grid-column:span 2"><label>Cliente / grupo</label><input type="text" id="res-cliente" placeholder="Ej: Comida empresa Martínez" oninput="resField('cliente',this.value)"/></div>
          <div class="fg"><label>Teléfono</label><input type="tel" id="res-telefono" oninput="resField('telefono',this.value)"/></div>
          <div class="fg"><label>Local</label><select id="res-local" onchange="resField('restaurante',this.value)"><option value="">— Elegir —</option>${cfg.users.map(u=>`<option value="${escAttr(u.restaurant)}">${escHtml(u.restaurant)}</option>`).join('')}</select></div>
        </div>
        <div class="men-top-grid" style="grid-template-columns:2fr 1fr">
          <div class="fg"><label>Menú</label><select id="res-menu" onchange="resSetMenu(this.value)"></select></div>
          <div class="fg"><label>Precio por persona €</label><input type="number" id="res-precio" min="0" step="0.01" placeholder="0.00" oninput="resField('precio',this.value)"/></div>
        </div>
        <div class="fg"><label>Notas (alergias, horario, decoración…)</label><textarea id="res-notas" rows="2" oninput="resField('notas',this.value)"></textarea></div>
        <div style="font-weight:700;font-size:13px;margin:14px 0 4px;color:var(--pri)">Platos elegidos del menú</div>
        <div class="pk-mut" style="font-size:12px;margin-bottom:8px">Marca los platos concretos que tomará el grupo. En los bloques «a escoger» puedes indicar cuántos comensales piden cada plato.</div>
        <div id="res-bloques"></div>
        <div class="men-resumen" id="res-resumen" style="margin-top:14px"></div>
      </div>
      <div class="esc-modal-ft">
        <div style="display:flex;align-items:center;gap:12px">
          <button class="btn btn-no btn-sm" id="res-btn-del" style="display:none" onclick="resDelete()">Eliminar</button>
        </div>
        <div class="esc-modal-ft-r">
          <button class="btn btn-ghost btn-sm" onclick="resPrintReserva()">Imprimir</button>
          <button class="btn btn-ghost btn-sm" onclick="resCloseModal()">Cancelar</button>
          <button class="btn btn-pri btn-sm" onclick="resSave()">Guardar reserva</button>
        </div>
      </div>
    </div>
  </div>`;
}
function resMenuOptions(){
  const local=_resDraft?.restaurante||'';
  const opts=Object.entries(_menAllData)
    .filter(([,m])=>m&&(!local||(m.restaurante||'global')==='global'||m.restaurante===local))
    .sort((a,b)=>(a[1].nombre||'').localeCompare(b[1].nombre||'','es'));
  const cur=_resDraft?.menuId||'';
  const missing=cur&&!opts.some(([id])=>id===cur);
  return `<option value="">— Sin menú (a la carta) —</option>`
    +(missing?`<option value="${escAttr(cur)}">${escHtml(_resDraft.menuNombre||'Menú')}${_menAllData[cur]?'':' (eliminado)'}</option>`:'')
    +opts.map(([id,m])=>`<option value="${escAttr(id)}">${escHtml(m.nombre||'Sin nombre')}${parseFloat(m.pvp)>0?' · '+escFmt(m.pvp):''}</option>`).join('');
}
function resOpenModal(id=null,fecha=null){
  _resEditId=id;
  const src=id&&_resAllData[id]?_resAllData[id]:null;
  const localDef=document.getElementById('res-local-filter')?.value||(cfg.users.length===1?cfg.users[0].restaurant:'');
  _resDraft=src?JSON.parse(JSON.stringify({
    fecha:src.fecha||'',hora:src.hora||'',cliente:src.cliente||'',telefono:src.telefono||'',
    personas:parseInt(src.personas)||1,restaurante:src.restaurante||'',estado:src.estado||'pendiente',
    notas:src.notas||'',menuId:src.menuId||'',menuNombre:src.menuNombre||'',precio:src.precio||'',
    seleccion:Array.isArray(src.seleccion)?src.seleccion:[]
  })):{fecha:fecha||resISO(new Date()),hora:'14:00',cliente:'',telefono:'',personas:10,restaurante:localDef,
    estado:'pendiente',notas:'',menuId:'',menuNombre:'',precio:'',seleccion:[]};
  _resDraft.seleccion.forEach(b=>{ if(!Array.isArray(b.platos)) b.platos=[]; });
  document.getElementById('res-modal-title').textContent=id?'Editar reserva':'Nueva reserva';
  document.getElementById('res-btn-del').style.display=id?'':'none';
  ['fecha','hora','cliente','telefono','personas','estado','notas','precio'].forEach(k=>{
    const el=document.getElementById('res-'+k); if(el) el.value=_resDraft[k]??'';
  });
  document.getElementById('res-local').value=_resDraft.restaurante;
  document.getElementById('res-menu').innerHTML=resMenuOptions();
  document.getElementById('res-menu').value=_resDraft.menuId;
  resRenderBloques();
  document.getElementById('res-modal-ov').style.display='flex';
}
function resCloseModal(){
  document.getElementById('res-modal-ov').style.display='none';
  _resEditId=null; _resDraft=null;
}
function resField(k,v){
  if(!_resDraft) return;
  if(k==='personas') _resDraft.personas=Math.max(1,parseInt(v)||1);
  else _resDraft[k]=v;
  if(k==='restaurante'){
    const sel=document.getElementById('res-menu');
    sel.innerHTML=resMenuOptions(); sel.value=_resDraft.menuId;
  }
  if(k==='personas'||k==='precio') resRenderBloques();
}
function resSetMenu(menuId){
  if(!_resDraft) return;
  const m=_menAllData[menuId];
  const changed=menuId!==_resDraft.menuId;
  _resDraft.menuId=menuId;
  _resDraft.menuNombre=m?m.nombre||'':'';
  if(changed){
    _resDraft.seleccion=menuId?resBuildSeleccion(menuId,[]):[];
    if(m&&parseFloat(m.pvp)>0){ _resDraft.precio=parseFloat(m.pvp); document.getElementById('res-precio').value=_resDraft.precio; }
  }
  resRenderBloques();
}
function resTogglePlato(bi,escId,on){
  const b=_resDraft?.seleccion?.[bi]; if(!b) return;
  const i=b.platos.findIndex(p=>p.escId===escId);
  if(on&&i<0) b.platos.push({escId,nombre:_escAllData[escId]?.nombre||'',cant:null});
  if(!on&&i>=0) b.platos.splice(i,1);
  resRenderBloques();
}
function resSetCant(bi,escId,v){
  const p=_resDraft?.seleccion?.[bi]?.platos?.find(x=>x.escId===escId); if(!p) return;
  const n=parseInt(v); p.cant=isNaN(n)||n<=0?null:n;
  resRenderResumen();
  resRenderBloqueInfo(bi);
}
function resTodos(bi,on){
  const b=_resDraft?.seleccion?.[bi]; if(!b) return;
  if(on){
    resOpcionesBloque(_resDraft.menuId,b.bloqueId).forEach(id=>{
      if(!b.platos.some(p=>p.escId===id)) b.platos.push({escId:id,nombre:_escAllData[id]?.nombre||'',cant:null});
    });
  } else b.platos=[];
  resRenderBloques();
}
function resRenderBloqueInfo(bi){
  const el=document.getElementById('res-binfo-'+bi); if(!el||!_resDraft) return;
  const c=resCalc(_resDraft); const x=c.bloques[bi];
  el.textContent=x?(x.info+(x.platos.length?' · '+escFmt(x.coste):'')):'';
}
function resRenderBloques(){
  const cont=document.getElementById('res-bloques'); if(!cont||!_resDraft) return;
  if(!_resDraft.menuId){
    cont.innerHTML='<p class="pk-mut" style="font-size:13px">Sin menú asignado (a la carta). Elige un menú si quieres seleccionar sus platos.</p>';
    resRenderResumen(); return;
  }
  const menuExiste=!!_menAllData[_resDraft.menuId];
  const c=resCalc(_resDraft);
  cont.innerHTML=(menuExiste?'':'<div class="men-warn">⚠ El menú original ya no existe: se muestran los platos guardados en la reserva.</div>')
  +_resDraft.seleccion.map((b,bi)=>{
    const t=MEN_TIPOS[b.tipo]||MEN_TIPOS.fijo;
    const x=c.bloques[bi];
    let ids=menuExiste?resOpcionesBloque(_resDraft.menuId,b.bloqueId):[];
    b.platos.forEach(p=>{ if(!ids.includes(p.escId)) ids.push(p.escId); });
    const rows=ids.map(id=>{
      const p=b.platos.find(q=>q.escId===id), on=!!p;
      const e=_escAllData[id];
      const xr=x&&x.platos.find(q=>q.escId===id);
      return `<div class="res-opt${on?' sel':''}">
        <label><input type="checkbox" ${on?'checked':''} onchange="resTogglePlato(${bi},'${id}',this.checked)"/>
        <span class="res-opt-n">${escHtml(e?e.nombre:(p?.nombre||'Plato eliminado'))}</span></label>
        ${on&&b.tipo==='escoger'?`<input type="number" min="0" step="1" class="men-peso" value="${p.cant||''}" placeholder="—" title="Comensales que piden este plato" oninput="resSetCant(${bi},'${id}',this.value)"/><span class="pk-mut">pax</span>`:''}
        ${on&&xr&&b.tipo!=='escoger'?`<span class="pk-mut">${resFmtRac(xr.rac)} ${b.tipo==='compartir'?'tanda'+(xr.rac===1?'':'s'):'rac.'}</span>`:''}
        <span class="pk-price">${e?escFmt(escCosteTotal(e)):'—'}</span>
      </div>`;
    }).join('')||'<div class="pk-mut" style="font-size:12px">Este bloque no tiene platos en el menú</div>';
    return `<div class="men-bloque">
      <div class="res-bloque-hd">
        <div style="font-weight:700;color:var(--pri)">${t.ico} ${escHtml(b.titulo||'Bloque')} <span class="men-tipo">${t.l}${b.tipo==='compartir'?' ÷'+(b.porCada||4):''}</span></div>
        <div style="display:flex;gap:6px;align-items:center">
          <span class="pk-mut" style="font-size:12px" id="res-binfo-${bi}">${x?escHtml(x.info)+(x.platos.length?' · '+escFmt(x.coste):''):''}</span>
          ${menuExiste?`<button class="btn btn-ghost btn-xs" onclick="resTodos(${bi},true)">Todos</button><button class="btn btn-ghost btn-xs" onclick="resTodos(${bi},false)">Ninguno</button>`:''}
        </div>
      </div>
      ${rows}
    </div>`;
  }).join('');
  resRenderResumen();
}
function resRenderResumen(){
  const el=document.getElementById('res-resumen'); if(!el||!_resDraft) return;
  if(!_resDraft.menuId){ el.innerHTML=''; return; }
  const c=resCalc(_resDraft);
  const precio=parseFloat(_resDraft.precio)||0;
  const rows=[
    ['Coste estimado por persona',escFmt(c.costePP)],
    [`Coste total (${c.N} pers.)`,escFmt(c.coste)]
  ];
  if(precio>0){
    rows.push([`Total a cobrar (${c.N} × ${escFmt(precio)})`,escFmt(c.ingreso)]);
    rows.push(['Food cost',c.fc.toFixed(1)+' %']);
    rows.push(['Margen',escFmt(c.ingreso-c.coste)]);
  }
  el.innerHTML=rows.map(([k,v])=>`<div class="men-sum-r"><span>${k}</span><strong>${v}</strong></div>`).join('')
    +c.avisos.map(a=>`<div class="men-warn">⚠ ${escHtml(a)}</div>`).join('');
}

/* ── Guardar / borrar ──────────────────────────────────────────────── */
function _resBuildData(){
  const d=_resDraft;
  return {
    fecha:d.fecha,hora:d.hora||'',cliente:(d.cliente||'').trim(),telefono:(d.telefono||'').trim(),
    personas:Math.max(1,parseInt(d.personas)||1),restaurante:d.restaurante||'',
    estado:RES_ESTADOS[d.estado]?d.estado:'pendiente',notas:(d.notas||'').trim(),
    menuId:d.menuId||'',menuNombre:d.menuNombre||'',precio:parseFloat(d.precio)||0,
    seleccion:(d.seleccion||[]).map(b=>({
      bloqueId:b.bloqueId||'',titulo:b.titulo||'',tipo:b.tipo||'fijo',porCada:parseInt(b.porCada)||4,
      platos:(b.platos||[]).filter(p=>p.escId).map(p=>({escId:p.escId,nombre:_escAllData[p.escId]?.nombre||p.nombre||'',cant:parseInt(p.cant)>0?parseInt(p.cant):null}))
    })),
    updatedAt:Date.now()
  };
}
function resSave(){
  if(!fbDb){toast('Sin conexión Firebase','#dc2626');return;}
  if(!_resDraft) return;
  const data=_resBuildData();
  if(!data.fecha){toast('Indica la fecha','#dc2626');return;}
  if(!data.cliente){toast('Escribe el nombre del cliente','#dc2626');return;}
  if(!data.restaurante){toast('Elige el local','#dc2626');return;}
  const ref=_resEditId?fbDb.ref('reservas/'+_resEditId):fbDb.ref('reservas').push();
  data.createdAt=_resEditId?(_resAllData[_resEditId]?.createdAt||Date.now()):Date.now();
  ref.set(data).then(()=>{
    _resWeekStart=resMonday(resParse(data.fecha));
    resCloseModal(); resRender(); toast('Reserva guardada','#16a34a');
  }).catch(e=>toast('Error: '+e.message,'#dc2626'));
}
function resDelete(){
  if(!_resEditId||!confirm('¿Eliminar esta reserva?')) return;
  fbDb.ref('reservas/'+_resEditId).remove().then(()=>{resCloseModal();toast('Reserva eliminada','#888');});
}

/* ── Impresión ─────────────────────────────────────────────────────── */
function _resOpenPrint(title,body){
  const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title>
  <style>body{font-family:Arial,sans-serif;padding:28px;color:#111;max-width:820px;margin:0 auto}h1{font-size:22px;margin:0 0 4px;color:#1a1a2e}h2{font-size:15px;margin:22px 0 6px;color:#1a1a2e}.meta{color:#555;font-size:13px;margin-bottom:16px}table{width:100%;border-collapse:collapse;margin-bottom:14px}td,th{border-bottom:1px solid #e5e7eb;padding:6px 8px;font-size:13px;text-align:left}th{background:#f0f4ff}.r{text-align:right}.nota{padding:8px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;font-size:13px;margin-bottom:10px}@media print{body{padding:8px}}</style></head><body>${body}
  <script>window.onload=()=>{window.print()}<\/script></body></html>`;
  const w=window.open('','_blank');
  if(w){w.document.write(html);w.document.close();}
  else toast('Activa los popups para imprimir','#d97706',4000);
}
function _resDetalleHTML(r){
  const c=resCalc(r);
  const st=RES_ESTADOS[r.estado]||RES_ESTADOS.pendiente;
  const bl=c.bloques.map(x=>{
    const t=MEN_TIPOS[x.b.tipo]||MEN_TIPOS.fijo;
    return `<tr><th colspan="2">${escHtml(x.b.titulo||'')} <span style="font-weight:400;color:#666;font-size:12px">${t.l} · ${escHtml(x.info)}</span></th></tr>`
      +(x.platos.map(p=>`<tr><td>${escHtml(p.nombre)}</td><td class="r">${resFmtRac(p.rac)} ${x.b.tipo==='compartir'?'tanda'+(p.rac===1?'':'s'):'rac.'}${x.b.tipo==='escoger'&&!(parseInt(p.cant)>0)?' (estimado)':''}</td></tr>`).join('')||'<tr><td colspan="2" style="color:#999">Sin platos elegidos</td></tr>');
  }).join('');
  return `<h2>${escHtml(r.hora||'')} · ${escHtml(r.cliente||'')} · ${parseInt(r.personas)||0} pax</h2>
    <div class="meta">${escHtml(r.restaurante||'')} · Menú: <strong>${escHtml(r.menuNombre||'—')}</strong> · ${st.l}${r.telefono?' · Tel. '+escHtml(r.telefono):''}</div>
    ${r.notas?`<div class="nota">${escHtml(r.notas)}</div>`:''}
    <table>${bl}</table>`;
}
function resPrintReserva(){
  if(!_resDraft) return;
  const r=_resBuildData();
  _resOpenPrint('Reserva '+(r.cliente||''),`<h1>📅 Reserva · ${escHtml(resFechaLarga(r.fecha))}</h1>${_resDetalleHTML(r)}`);
}
// Hoja de cocina: todas las reservas (no canceladas) de un día, con el
// total de raciones por plato sumando todos los grupos.
function resHojaCocina(fecha){
  const local=document.getElementById('res-local-filter')?.value||'';
  const rs=Object.values(_resAllData).filter(r=>r&&r.fecha===fecha&&r.estado!=='cancelada'&&(!local||r.restaurante===local))
    .sort((a,b)=>(a.hora||'').localeCompare(b.hora||''));
  if(!rs.length){ toast('No hay reservas ese día','#888'); return; }
  const tot=new Map();
  rs.forEach(r=>resCalc(r).bloques.forEach(x=>x.platos.forEach(p=>{
    const k=p.escId;
    const o=tot.get(k)||{nombre:p.nombre,rac:0,grupos:0};
    o.rac+=p.rac; o.grupos++; tot.set(k,o);
  })));
  const pax=rs.reduce((s,r)=>s+(parseInt(r.personas)||0),0);
  const totRows=[...tot.values()].sort((a,b)=>a.nombre.localeCompare(b.nombre,'es'))
    .map(o=>`<tr><td>${escHtml(o.nombre)}</td><td class="r">${o.grupos}</td><td class="r"><strong>${resFmtRac(Math.ceil(o.rac*10)/10)}</strong></td></tr>`).join('');
  _resOpenPrint('Hoja de cocina '+fecha,`<h1>🧑‍🍳 Hoja de cocina · ${escHtml(resFechaLarga(fecha))}</h1>
    <div class="meta">${local?escHtml(local)+' · ':''}${rs.length} ${rs.length===1?'reserva':'reservas'} · ${pax} comensales</div>
    <h2>Total de raciones por plato</h2>
    <table><tr><th>Plato</th><th class="r">Grupos</th><th class="r">Raciones</th></tr>${totRows}</table>
    ${rs.map(_resDetalleHTML).join('')}`);
}

/* ── Importar reservas (archivo JSON) ──────────────────────────────
   Formato: {"reservas":[{fecha:'YYYY-MM-DD',hora,cliente,telefono,personas,
              menu:'nombre del menú' (opcional),precio,notas,estado,restaurante}]}
   Se puede subir también un array directamente. Antes de guardar se muestra
   una vista previa donde se elige el local, el estado y el menú de cada fila.
   Las reservas se AÑADEN: no se borra ni se modifica ninguna existente. */
let _resImp=null;
function resImportFile(input){
  const f=input.files&&input.files[0]; input.value='';
  if(!f) return;
  const rd=new FileReader();
  rd.onload=()=>{
    let j;
    try{ j=JSON.parse(rd.result); }catch(e){ toast('El archivo no es un JSON válido','#dc2626'); return; }
    const arr=Array.isArray(j)?j:(j&&Array.isArray(j.reservas)?j.reservas:null);
    if(!arr||!arr.length){ toast('No hay reservas en el archivo','#dc2626'); return; }
    resImportOpen(arr);
  };
  rd.readAsText(f);
}
// Busca el menú que corresponde al texto del archivo: por nombre, y si no,
// por precio (único menú con ese PVP en el local).
function resImportMatchMenu(hint,precio,local){
  const cands=Object.entries(_menAllData).filter(([,m])=>m&&(!local||(m.restaurante||'global')==='global'||m.restaurante===local));
  const h=escNorm(hint||'');
  if(h&&!/^carta$|a la carta/.test(h)){
    const exact=cands.find(([,m])=>escNorm(m.nombre||'')===h); if(exact) return exact[0];
    const inc=cands.filter(([,m])=>{ const n=escNorm(m.nombre||''); return n&&(n.includes(h)||h.includes(n)); });
    if(inc.length===1) return inc[0][0];
  }
  const pr=parseFloat(precio);
  if(pr>0&&h){
    const byP=cands.filter(([,m])=>Math.abs((parseFloat(m.pvp)||0)-pr)<0.01);
    if(byP.length===1) return byP[0][0];
  }
  return '';
}
function resImportOpen(arr){
  const localDef=document.getElementById('res-local-filter')?.value||(cfg.users.length===1?cfg.users[0].restaurant:'');
  const ex=new Set(Object.values(_resAllData).map(r=>r&&(r.fecha+'|'+(r.hora||'')+'|'+escNorm(r.cliente||''))));
  _resImp={local:localDef,estado:'confirmada',rows:arr.map(r=>{
    const row={
      fecha:String(r.fecha||'').slice(0,10),hora:String(r.hora||'').slice(0,5),cliente:String(r.cliente||'').trim(),
      telefono:String(r.telefono||'').trim(),personas:Math.max(1,parseInt(r.personas)||1),
      menuHint:String(r.menu||r.menuNombre||'').trim(),precio:parseFloat(r.precio)||0,
      notas:String(r.notas||'').trim(),estado:RES_ESTADOS[r.estado]?r.estado:'',restaurante:String(r.restaurante||'').trim()
    };
    row.valida=/^\d{4}-\d{2}-\d{2}$/.test(row.fecha)&&!!row.cliente;
    row.existe=ex.has(row.fecha+'|'+row.hora+'|'+escNorm(row.cliente));
    row.on=row.valida&&!row.existe;
    row.menuId=null; // null = automático según el local
    return row;
  })};
  resImportRender();
  document.getElementById('res-imp-ov').style.display='flex';
}
function resImportClose(){ document.getElementById('res-imp-ov').style.display='none'; _resImp=null; }
function resImportSet(k,v){ if(!_resImp) return; _resImp[k]=v; resImportRender(); }
function resImportRow(i,k,v){
  const r=_resImp?.rows?.[i]; if(!r) return;
  r[k]=v;
  if(k!=='on') resImportRender(); else resImportCount();
}
function resImportMenuOf(r){
  const local=r.restaurante||_resImp.local;
  return r.menuId!==null?r.menuId:resImportMatchMenu(r.menuHint,r.precio,local);
}
function resImportCount(){
  const b=document.getElementById('res-imp-go'); if(!b||!_resImp) return;
  const n=_resImp.rows.filter(r=>r.on).length;
  b.textContent=`Importar ${n} ${n===1?'reserva':'reservas'}`; b.disabled=!n;
}
function resImportRender(){
  const el=document.getElementById('res-imp-body'); if(!el||!_resImp) return;
  const st=_resImp;
  const nEx=st.rows.filter(r=>r.existe).length, nInv=st.rows.filter(r=>!r.valida).length;
  const menus=Object.entries(_menAllData).sort((a,b)=>(a[1].nombre||'').localeCompare(b[1].nombre||'','es'));
  const rows=st.rows.map((r,i)=>{
    const mid=resImportMenuOf(r);
    const opts=`<option value="">A la carta / sin menú</option>`+menus.map(([id,m])=>`<option value="${escAttr(id)}" ${id===mid?'selected':''}>${escHtml(m.nombre||'')}${parseFloat(m.pvp)>0?' · '+escFmt(m.pvp):''}</option>`).join('');
    const aviso=!r.valida?'<span class="res-imp-bad">Falta fecha o cliente</span>':r.existe?'<span class="res-imp-bad">Ya existe</span>':'';
    const hintTxt=r.menuHint&&!mid?`<div class="res-imp-hint">En el archivo: «${escHtml(r.menuHint)}»</div>`:'';
    return `<tr class="${r.on?'':'off'}">
      <td><input type="checkbox" ${r.on?'checked':''} ${r.valida?'':'disabled'} onchange="resImportRow(${i},'on',this.checked)"/></td>
      <td style="white-space:nowrap">${escHtml(r.fecha)}<br><span class="pk-mut">${escHtml(r.hora||'—')}</span></td>
      <td><strong>${escHtml(r.cliente)}</strong>${r.telefono?`<br><span class="pk-mut">${escHtml(r.telefono)}</span>`:''}${aviso?'<br>'+aviso:''}</td>
      <td style="text-align:center">${r.personas}</td>
      <td><select class="res-imp-sel" onchange="resImportRow(${i},'menuId',this.value)">${opts}</select>${hintTxt}</td>
      <td class="res-imp-notas">${escHtml(r.notas)}</td>
    </tr>`;
  }).join('');
  el.innerHTML=`
    <div class="men-top-grid" style="grid-template-columns:1fr 1fr">
      <div class="fg"><label>Local de las reservas</label><select onchange="resImportSet('local',this.value)"><option value="">— Elegir —</option>${cfg.users.map(u=>`<option value="${escAttr(u.restaurant)}" ${u.restaurant===st.local?'selected':''}>${escHtml(u.restaurant)}</option>`).join('')}</select></div>
      <div class="fg"><label>Estado</label><select onchange="resImportSet('estado',this.value)">${Object.entries(RES_ESTADOS).map(([k,v])=>`<option value="${k}" ${k===st.estado?'selected':''}>${v.l}</option>`).join('')}</select></div>
    </div>
    <div class="pk-mut" style="font-size:12px;margin:4px 0 8px">${st.rows.length} reservas en el archivo${nEx?` · ${nEx} ya existen (desmarcadas)`:''}${nInv?` · ${nInv} sin fecha o cliente`:''}. Se añaden sin borrar nada. Los platos concretos de cada menú se eligen después, abriendo cada reserva.</div>
    <div style="overflow-x:auto"><table class="res-imp-tbl">
      <tr><th></th><th>Fecha</th><th>Cliente</th><th>Pax</th><th>Menú</th><th>Notas</th></tr>${rows}
    </table></div>`;
  resImportCount();
}
function resImportSave(){
  if(!fbDb){toast('Sin conexión Firebase','#dc2626');return;}
  const st=_resImp; if(!st) return;
  const sel=st.rows.filter(r=>r.on&&r.valida);
  if(!sel.length) return;
  if(sel.some(r=>!(r.restaurante||st.local))){ toast('Elige el local de las reservas','#dc2626'); return; }
  const up={}, now=Date.now();
  sel.forEach((r,i)=>{
    const menuId=resImportMenuOf(r);
    const m=menuId&&_menAllData[menuId];
    const key=fbDb.ref('reservas').push().key;
    up['reservas/'+key]={
      fecha:r.fecha,hora:r.hora,cliente:r.cliente,telefono:r.telefono,personas:r.personas,
      restaurante:r.restaurante||st.local,estado:r.estado||st.estado,notas:r.notas,
      menuId:m?menuId:'',menuNombre:m?(m.nombre||''):'',
      precio:r.precio||(m?parseFloat(m.pvp)||0:0),
      seleccion:m?resBuildSeleccion(menuId,[]):[],
      createdAt:now+i,updatedAt:now+i,importado:true
    };
  });
  fbDb.ref().update(up).then(()=>{
    const f=sel.map(r=>r.fecha).sort()[0];
    _resWeekStart=resMonday(resParse(f));
    resImportClose(); resRender();
    toast(`${sel.length} reservas importadas`,'#16a34a');
  }).catch(e=>toast('Error: '+e.message,'#dc2626'));
}
function resImportModalHTML(){
  return `<div class="overlay" id="res-imp-ov" style="display:none" onclick="if(event.target===this)resImportClose()">
    <div class="esc-modal-box" style="max-width:1000px">
      <div class="esc-modal-hd"><h3>⬆ Importar reservas</h3><button class="btn btn-ghost btn-sm" onclick="resImportClose()">✕</button></div>
      <div id="res-imp-body" style="padding:0 24px 16px;overflow-y:auto"></div>
      <div class="esc-modal-ft"><div></div><div class="esc-modal-ft-r">
        <button class="btn btn-ghost btn-sm" onclick="resImportClose()">Cancelar</button>
        <button class="btn btn-pri btn-sm" id="res-imp-go" onclick="resImportSave()">Importar</button>
      </div></div>
    </div>
  </div>`;
}

/* ── Listener ──────────────────────────────────────────────────────── */
function resInitListener(){
  if(_resInit||!fbDb) return;
  _resInit=true;
  fbDb.ref('reservas').on('value',snap=>{
    _resAllData=snap.val()||{};
    resRender();
  });
}

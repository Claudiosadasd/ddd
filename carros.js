/* NEXORA AUTO · stand virtual (área pública de carros). Sem dependências. */
(function(){
'use strict';
var D=document,W=window,API='/functions/v1/';
var BL={"abarth":"logos/abarth.svg","acura":"logos/acura.svg","aion":"logos/aion.svg","aiways":"logos/aiways.svg","aixam":"logos/aixam.svg","alfaromeo":"logos/alfa-romeo.svg","alpine":"logos/alpine.svg","amc":"logos/amc.png","astonmartin":"logos/aston-martin.svg","audi":"logos/audi.svg","austin":"logos/austin.svg","autobianchi":"logos/autobianchi.svg","avatr":"logos/avatr.svg","baic":"logos/baic.svg","bentley":"logos/bentley.svg","bestune":"logos/bestune.png","bmw":"logos/bmw.svg","borgward":"logos/borgward.png","brilliance":"logos/brilliance.png","bugatti":"logos/bugatti.svg","buick":"logos/buick.png","byd":"logos/byd.svg","cadillac":"logos/cadillac.png","changan":"logos/changan.png","chery":"logos/chery.png","chevrolet":"logos/chevrolet.png","chrysler":"logos/chrysler.svg","citroen":"logos/citroen.svg","cupra":"logos/cupra.svg","dacia":"logos/dacia.svg","daewoo":"logos/daewoo.png","daf":"logos/daf.png","daihatsu":"logos/daihatsu.svg","datsun":"logos/datsun.png","detomaso":"logos/de-tomaso.png","deepal":"logos/deepal.svg","delorean":"logos/delorean.svg","denza":"logos/denza.svg","dfsk":"logos/dfsk.svg","dodge":"logos/dodge.png","dongfeng":"logos/dongfeng.png","donkervoort":"logos/donkervoort.png","dsautomobiles":"logos/ds.png","eagle":"logos/eagle.png","exeed":"logos/exeed.png","faw":"logos/faw.svg","ferrari":"logos/ferrari.svg","fiat":"logos/fiat.svg","fisker":"logos/fisker.png","ford":"logos/ford.png","forthing":"logos/forthing.svg","gac":"logos/gac.svg","geely":"logos/geely.svg","genesis":"logos/genesis.svg","gmc":"logos/gmc.png","greatwall":"logos/great-wall.png","haval":"logos/haval.png","hispanosuiza":"logos/hispano-suiza.png","holden":"logos/holden.svg","honda":"logos/honda.png","hongqi":"logos/hongqi.png","hummer":"logos/hummer.svg","hyundai":"logos/hyundai.svg","infiniti":"logos/infiniti.svg","isuzu":"logos/isuzu.svg","iveco":"logos/iveco.png","jac":"logos/jac.png","jaecoo":"logos/jaecoo.svg","jaguar":"logos/jaguar.svg","jeep":"logos/jeep.svg","jetour":"logos/jetour.svg","jetta":"logos/jetta.png","kgm":"logos/kgm.svg","kia":"logos/kia.svg","koenigsegg":"logos/koenigsegg.svg","lada":"logos/lada.svg","lamborghini":"logos/lamborghini.png","lancia":"logos/lancia.png","landrover":"logos/land-rover.svg","leapmotor":"logos/leapmotor.png","lexus":"logos/lexus.png","liauto":"logos/li-auto.png","lifan":"logos/lifan.png","ligier":"logos/ligier.png","lincoln":"logos/lincoln.svg","lotus":"logos/lotus.svg","lucid":"logos/lucid.png","luxgen":"logos/luxgen.png","lynkco":"logos/lynk-co.png","mahindra":"logos/mahindra.png","marutisuzuki":"logos/maruti-suzuki.svg","maserati":"logos/maserati.png","maxus":"logos/maxus.png","maybach":"logos/maybach.png","mazda":"logos/mazda.svg","mclaren":"logos/mclaren.svg","mercedesbenz":"logos/mercedes-benz.svg","mercury":"logos/mercury.png","mg":"logos/mg.png","microcar":"logos/microcar.png","mini":"logos/mini.svg","mitsubishi":"logos/mitsubishi.svg","morgan":"logos/morgan.png","nio":"logos/nio.png","nissan":"logos/nissan.svg","oldsmobile":"logos/oldsmobile.png","omoda":"logos/omoda.png","opel":"logos/opel.svg","pagani":"logos/pagani.png","perodua":"logos/perodua.png","peugeot":"logos/peugeot.svg","plymouth":"logos/plymouth.png","polestar":"logos/polestar.png","pontiac":"logos/pontiac.png","porsche":"logos/porsche.svg","proton":"logos/proton.png","ram":"logos/ram.svg","renault":"logos/renault.svg","rimac":"logos/rimac.png","rivian":"logos/rivian.svg","roewe":"logos/roewe.png","rollsroyce":"logos/rolls-royce.svg","rover":"logos/rover.png","saab":"logos/saab.png","saturn":"logos/saturn.png","scion":"logos/scion.png","seat":"logos/seat.svg","simca":"logos/simca.png","smart":"logos/smart.png","soueast":"logos/soueast.png","ssangyong":"logos/ssangyong.png","subaru":"logos/subaru.png","suzuki":"logos/suzuki.svg","talbot":"logos/talbot.png","tata":"logos/tata.png","tesla":"logos/tesla.svg","toyota":"logos/toyota.svg","trabant":"logos/trabant.svg","triumph":"logos/triumph.png","tvr":"logos/tvr.png","vauxhall":"logos/vauxhall.png","vinfast":"logos/vinfast.png","volkswagen":"logos/volkswagen.svg","volvo":"logos/volvo.svg","voyah":"logos/voyah.svg","wartburg":"logos/wartburg.png","wey":"logos/wey.png","wuling":"logos/wuling.png","xiaomi":"logos/xiaomi.svg","xpeng":"logos/xpeng.png","zastava":"logos/zastava.png","zeekr":"logos/zeekr.png","zenvo":"logos/zenvo.png","zotye":"logos/zotye.png","skoda":"logos/skoda.svg","fordmustang":"logos/ford-mustang.png","nissangtr":"logos/nissan-gt-r.png","dodgeviper":"logos/dodge-viper.png","sterling":"logos/sterling.png","ssc":"logos/ssc.png","peterbilt":"logos/peterbilt.png","freightliner":"logos/freightliner.png","brabus":"logos/brabus.png","toyotacrown":"logos/toyota-crown.png","hennessey":"logos/hennessey.png","corvette":"logos/corvette.png","toyotacentury":"logos/toyota-century.png","ds":"logos/ds.png","studebaker":"logos/studebaker.png","kenworth":"logos/kenworth.png","rezvani":"logos/rezvani.png","alpina":"logos/alpina.png","saleen":"logos/saleen.png","develsixteen":"logos/devel-sixteen.png","mack":"logos/mack.png","edsel":"logos/edsel.png","workhorse":"logos/workhorse.png","ih":"logos/ih.png","caterham":"logos/caterham.png","scania":"logos/scania.png","mercedesamg":"logos/mercedes-amg.png","lordstown":"logos/lordstown.png","lagonda":"logos/lagonda.png","bmwm":"logos/bmw-m.png","westernstar":"logos/western-star.png","toyotaalphard":"logos/toyota-alphard.png","vector":"logos/vector.png","nikola":"logos/nikola.png","audisport":"logos/audi-sport.png","kamaz":"logos/kamaz.png","spyker":"logos/spyker.png","hino":"logos/hino.png","uaz":"logos/uaz.png","noble":"logos/noble.png","tucker":"logos/tucker.png","troller":"logos/troller.png","nissannismo":"logos/nissan-nismo.png","man":"logos/man.png","faradayfuture":"logos/faraday-future.png","gumpert":"logos/gumpert.png","techart":"logos/techart.png","ariel":"logos/ariel.png","ktm":"logos/ktm.png","vlf":"logos/vlf.png","geo":"logos/geo.png","oshkosh":"logos/oshkosh.png","mitsuoka":"logos/mitsuoka.png","packard":"logos/packard.png","panoz":"logos/panoz.png","ruf":"logos/ruf.png","wmotors":"logos/w-motors.png","mansory":"logos/mansory.png","karma":"logos/karma.png","international":"logos/international.png","elemental":"logos/elemental.png","ultima":"logos/ultima.png","tank":"logos/tank.png","vencer":"logos/vencer.png","mosler":"logos/mosler.png","stutz":"logos/stutz.png","eicher":"logos/eicher.png","duesenberg":"logos/duesenberg.png","desoto":"logos/desoto.png","tramontana":"logos/tramontana.png","hiphi":"logos/hiphi.png","icbus":"logos/ic-bus.png","ginetta":"logos/ginetta.png","maz":"logos/maz.png","arrival":"logos/arrival.png","rossion":"logos/rossion.png","caparo":"logos/caparo.png","pininfarina":"logos/pininfarina.png","livan":"logos/livan.png","forcemotors":"logos/force-motors.png","irankhodro":"logos/iran-khodro.png","askam":"logos/askam.png","trumpchi":"logos/trumpchi.png","9ff":"logos/9ff.png","galaxy":"logos/galaxy.png","hsv":"logos/hsv.png","carlsson":"logos/carlsson.png","morris":"logos/morris.png","bufori":"logos/bufori.png","ac":"logos/ac.png","apollo":"logos/apollo.png","landwind":"logos/landwind.png","aurus":"logos/aurus.png","ascari":"logos/ascari.png","arrinera":"logos/arrinera.png","laraki":"logos/laraki.png","trion":"logos/trion.png","detroitelectric":"logos/detroit-electric.png","abt":"logos/abt.png","arash":"logos/arash.png","jmc":"logos/jmc.png","berkeley":"logos/berkeley.png","hillman":"logos/hillman.png","bac":"logos/bac.png","levc":"logos/levc.png","bitter":"logos/bitter.png","ats":"logos/ats.png","qoros":"logos/qoros.png","karlmannking":"logos/karlmann-king.png","brockway":"logos/brockway.png","irizar":"logos/irizar.png","gaz":"logos/gaz.png","mazzanti":"logos/mazzanti.png","yutong":"logos/yutong.png","alvis":"logos/alvis.png","auburn":"logos/auburn.png","jensen":"logos/jensen.png","kaiser":"logos/kaiser.png","merkur":"logos/merkur.png","venturi":"logos/venturi.png","dallara":"logos/dallara.png","erf":"logos/erf.png","suffolk":"logos/suffolk.png","keating":"logos/keating.png","radical":"logos/radical.png","marlin":"logos/marlin.png","artega":"logos/artega.png","zaz":"logos/zaz.png","setra":"logos/setra.png","sitrak":"logos/sitrak.png","singulato":"logos/singulato.png","alta":"logos/alta.png","tauro":"logos/tauro.png","zenos":"logos/zenos.png","franklin":"logos/franklin.png","melkus":"logos/melkus.png","praga":"logos/praga.png","aspark":"logos/aspark.png","piercearrow":"logos/pierce-arrow.png","ora":"logos/ora.png","kinglong":"logos/king-long.png","bharatbenz":"logos/bharatbenz.png","foden":"logos/foden.png","spaniagta":"logos/spania-gta.png","westfield":"logos/westfield.png","aria":"logos/aria.png","davidbrown":"logos/david-brown.png","fso":"logos/fso.png","shacman":"logos/shacman.png","hongyan":"logos/hongyan.png","elva":"logos/elva.png","gilbern":"logos/gilbern.png","iso":"logos/iso.png","scg":"logos/scg.png","drako":"logos/drako.png","tatra":"logos/tatra.png","bertone":"logos/bertone.png","mksportscars":"logos/mk-sportscars.png","riley":"logos/riley.png","willysoverland":"logos/willys-overland.png","elfin":"logos/elfin.png","horch":"logos/horch.png","marcos":"logos/marcos.png","wiesmann":"logos/wiesmann.png","leyland":"logos/leyland.png","mastretta":"logos/mastretta.png","pegaso":"logos/pegaso.png","canoo":"logos/canoo.png","arcfox":"logos/arcfox.png","geometry":"logos/geometry.png","dina":"logos/dina.png","fawjiefang":"logos/faw-jiefang.png","lister":"logos/lister.png","higer":"logos/higer.png","haima":"logos/haima.png","lobini":"logos/lobini.png","aro":"logos/aro.png","cizeta":"logos/cizeta.png","delage":"logos/delage.png","wanderer":"logos/wanderer.png","czinger":"logos/czinger.png","im":"logos/im.png","immotors":"logos/im.png","rox":"logos/rox.png","kraz":"logos/kraz.png","hindustan":"logos/hindustan.png","dartz":"logos/dartz.png","cole":"logos/cole.png","hudson":"logos/hudson.png","saipa":"logos/saipa.png","212":"logos/212.png","dkw":"logos/dkw.png","foton":"logos/foton.png","zarooq":"logos/zarooq.png","panhard":"logos/panhard.png","ronart":"logos/ronart.png","italdesign":"logos/italdesign.png","isottafraschini":"logos/isotta-fraschini.png","sisu":"logos/sisu.png","baojun":"logos/baojun.png","goldendragon":"logos/golden-dragon.png","fpv":"logos/fpv.png","abadal":"logos/abadal.png","gardnerdouglas":"logos/gardner-douglas.png","innocenti":"logos/innocenti.png","icar":"logos/icar.png","kaiyi":"logos/kaiyi.png","gma":"logos/gma.png","sany":"logos/sany.png","oltcit":"logos/oltcit.png","renaultkorea":"logos/renault-korea.png","dayun":"logos/dayun.png","beiben":"logos/beiben.png","zhongtong":"logos/zhongtong.png","lloyd":"logos/lloyd.png","cisitalia":"logos/cisitalia.png","correlalicorne":"logos/corre-la-licorne.png","gillet":"logos/gillet.png","intermeccanica":"logos/intermeccanica.png","pgo":"logos/pgo.png","aito":"logos/aito.png","inkas":"logos/inkas.png","xcmg":"logos/xcmg.png","weltmeister":"logos/weltmeister.png","camc":"logos/camc.png","osca":"logos/osca.png","spirra":"logos/spirra.png","diatto":"logos/diatto.png","englon":"logos/englon.png","mev":"logos/mev.png","mhero":"logos/mhero.png","maextro":"logos/maextro.png","hofele":"logos/hofele.png","stelato":"logos/stelato.png","bowler":"logos/bowler.png","changfeng":"logos/changfeng.png","hawtai":"logos/hawtai.png","abbottdetroit":"logos/abbott-detroit.png","berliet":"logos/berliet.png","bizzarrini":"logos/bizzarrini.png","bristol":"logos/bristol.png","brooke":"logos/brooke.png","hommell":"logos/hommell.png","hupmobile":"logos/hupmobile.png","isdera":"logos/isdera.png","hafei":"logos/hafei.png","ankai":"logos/ankai.png","devalliet":"logos/devalliet.png","rising":"logos/rising.png","fangchengbao":"logos/fangchengbao.png","puritalia":"logos/puritalia.png","yangwang":"logos/yangwang.png","luxeed":"logos/luxeed.png"};
function $(i){return D.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function loc(){return W.NX_LOC||'pt-PT'}
function eur(n){try{return new Intl.NumberFormat(loc(),{style:'currency',currency:'EUR',maximumFractionDigits:0}).format(n)}catch(e){return n+' €'}}
function num(n){try{return Number(n).toLocaleString(loc())}catch(e){return String(n)}}
function bkey(b){return String(b||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'')}
function mono(b){var w=String(b||'?').replace(/[^A-Za-zÀ-ÿ0-9 -]/g,'').split(/[\s-]+/).filter(Boolean);return (w.length>1?w[0][0]+w[1][0]:String(w[0]||'?').slice(0,2)).toUpperCase()}
function api(path,opt){opt=opt||{};return fetch(API+path,{method:opt.body?'POST':'GET',headers:opt.body?{'Content-Type':'application/json'}:{},body:opt.body?JSON.stringify(opt.body):undefined}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){return {ok:r.ok,s:r.status,j:j}})}).catch(function(){return {ok:false,s:0,j:{error:'Sem ligação. Tente novamente.'}}})}
function ph(it){ /* bloco de imagem de um cartão */
  var u=BL[bkey(it.brand)];
  var inner=it.cover?'<img class="cv" src="'+esc(it.cover)+'" alt="'+esc(it.brand+' '+it.model)+'" loading="lazy" decoding="async">':(u?'<img class="lg" src="/'+esc(u)+'" alt="'+esc(it.brand)+'" loading="lazy" data-m="'+esc(mono(it.brand))+'">':'<span class="mono">'+esc(mono(it.brand))+'</span>');
  return '<div class="ph">'+inner+(it.photos>1?'<span class="cnt">'+it.photos+' fotos</span>':'')+'</div>';
}
D.addEventListener('error',function(e){var t=e.target;if(t&&t.tagName==='IMG'&&t.hasAttribute&&t.hasAttribute('data-m')&&t.parentNode){var s=D.createElement('span');s.className='mono';s.textContent=t.getAttribute('data-m');t.parentNode.replaceChild(s,t)}},true);

var Q={brand:'',city:'',fuel:'',min:'',max:'',ymin:'',kmax:'',q:'',sort:'recent',page:1,stand:''};
var facetsDone=false,reqN=0;
function qs(){var p=[];['brand','city','fuel','min','max','ymin','kmax','q','sort','stand'].forEach(function(k){if(Q[k])p.push(k+'='+encodeURIComponent(Q[k]))});if(Q.page>1)p.push('page='+Q.page);return p.join('&')}
function syncUrl(replace){var s=qs();var u='/carros.html'+(s?'?'+s:'');try{history[replace?'replaceState':'pushState'](null,'',u)}catch(e){}}
function readUrl(){
  var p=new URLSearchParams(location.search);
  Object.keys(Q).forEach(function(k){Q[k]=k==='page'?1:k==='sort'?'recent':''});
  ['brand','city','fuel','min','max','ymin','kmax','q','sort','stand'].forEach(function(k){if(p.get(k))Q[k]=p.get(k).slice(0,60)});
  Q.page=Math.max(1,Math.min(200,parseInt(p.get('page'),10)||1));
  return p.get('id');
}
function fillControls(){
  $('qQ').value=Q.q;$('qB').value=Q.brand;$('qM').value=Q.max;$('fB').value=Q.brand;$('fC').value=Q.city;$('fMin').value=Q.min;$('fMax').value=Q.max;$('fY').value=Q.ymin;$('fK').value=Q.kmax;$('sSort').value=Q.sort;
  Array.prototype.forEach.call($('fF').children,function(c){c.setAttribute('aria-pressed',String(c.getAttribute('data-v').toLowerCase()===Q.fuel.toLowerCase()))});
}
function opts(sel,list,first,keep){
  var v=sel.value;sel.innerHTML='<option value="">'+esc(first)+'</option>'+list.map(function(x){return '<option value="'+esc(x.v)+'">'+esc(x.v)+' ('+x.n+')</option>'}).join('');sel.value=keep!==undefined?keep:v;
}
function loadFacets(f){
  facetsDone=true;
  opts($('qB'),f.brands,'Todas as marcas',Q.brand);opts($('fB'),f.brands,'Todas',Q.brand);opts($('fC'),f.cities,'Todo o país',Q.city);
  $('fF').innerHTML=f.fuels.map(function(x){return '<button type="button" class="chip" data-v="'+esc(x.v)+'" aria-pressed="false">'+esc(x.v)+' ('+x.n+')</button>'}).join('');
  fillControls();
}
function card(it){
  return '<a class="card" href="/carros.html?id='+esc(it.id)+'" data-id="'+esc(it.id)+'">'+ph(it)+'<div class="cb"><div class="t">'+esc(it.brand+' '+it.model)+'</div><div class="v">'+esc(it.version||'\u00a0')+'</div>'+
   '<div class="s">'+esc(it.year||'—')+' · '+num(it.km||0)+' km'+(it.fuel?' · '+esc(it.fuel):'')+'</div><div class="pr">'+eur(it.price)+'</div><div class="st">'+esc(it.stand)+(it.city?' · '+esc(it.city):'')+'</div></div></a>';
}
function load(){
  var n=++reqN;
  $('grid').innerHTML='<div class="sk"></div><div class="sk"></div><div class="sk"></div>';
  var s=qs();
  api('public-cars?'+s+(s?'&':'')+(facetsDone?'':'facets=1')).then(function(r){
    if(n!==reqN)return;
    if(!r.ok){$('cnt').textContent='Não foi possível carregar os anúncios.';$('grid').innerHTML='<div class="empty">Tente novamente dentro de instantes.</div>';return}
    var j=r.j;if(j.facets)loadFacets(j.facets);
    $('cnt').textContent=j.total===0?'Nenhum anúncio encontrado':(j.total===1?'1 anúncio':j.total+' anúncios');
    $('grid').innerHTML=j.items.length?j.items.map(card).join(''):'<div class="empty" style="grid-column:1/-1"><b>Sem resultados para estes filtros.</b><br>Alargue o preço, retire uma marca ou limpe os filtros.</div>';
    pager(j.page,j.pages);
  });
}
function pager(p,total){
  var b=[];if(total>1){
    b.push('<button type="button" data-p="'+(p-1)+'"'+(p<=1?' disabled':'')+' aria-label="Anterior">‹</button>');
    var from=Math.max(1,p-2),to=Math.min(total,p+2);
    if(from>1)b.push('<button type="button" data-p="1">1</button>'+(from>2?'<button disabled>…</button>':''));
    for(var i=from;i<=to;i++)b.push('<button type="button" data-p="'+i+'"'+(i===p?' aria-current="true"':'')+'>'+i+'</button>');
    if(to<total)b.push((to<total-1?'<button disabled>…</button>':'')+'<button type="button" data-p="'+total+'">'+total+'</button>');
    b.push('<button type="button" data-p="'+(p+1)+'"'+(p>=total?' disabled':'')+' aria-label="Seguinte">›</button>');
  }
  $('pg').innerHTML=b.join('');
}
function apply(push){Q.page=1;syncUrl(!push);fillControls();load()}
function showList(){$('detView').style.display='none';$('listView').style.display='';$('heroSec').style.display='';setMeta();}
function setMeta(t,d){D.title=t||'Carros usados e seminovos em stands de Portugal · NEXORA AUTO';var m=D.querySelector('meta[name=description]');if(m)m.setAttribute('content',d||'Stand virtual da NEXORA AUTO: procure carros usados e seminovos de stands automóveis portugueses, filtre por marca, preço, ano e quilómetros e contacte diretamente o stand.');var ld=$('ldj');if(ld&&!t)ld.remove()}

/* ---------- ficha ---------- */
var G={list:[],i:0};
function gshow(i){
  var n=G.list.length;if(!n)return;G.i=(i+n)%n;
  var img=$('gBig');if(img)img.src=G.list[G.i].full;
  Array.prototype.forEach.call(D.querySelectorAll('#gTh button'),function(b,k){b.setAttribute('aria-current',String(k===G.i))});
}
function lbOpen(){if(!G.list.length)return;$('lbI').src=G.list[G.i].full;$('lb').classList.add('on')}
function lbStep(d){gshow(G.i+d);$('lbI').src=G.list[G.i].full}
function showDetail(id){
  $('listView').style.display='none';$('heroSec').style.display='none';var v=$('detView');v.style.display='';
  v.innerHTML='<div class="crumb"><a href="/carros.html" data-back="1">← Todos os anúncios</a></div><div class="sk" style="height:420px"></div>';scrollTo(0,0);
  api('public-car?id='+encodeURIComponent(id)).then(function(r){
    if(!r.ok){v.innerHTML='<div class="crumb"><a href="/carros.html" data-back="1">← Todos os anúncios</a></div><div class="empty"><b>Este anúncio já não está disponível.</b><br>Pode ter sido vendido ou retirado pelo stand.</div>';setMeta('Anúncio indisponível · NEXORA AUTO');return}
    var c=r.j,t=c.brand+' '+c.model+(c.version?' '+c.version:'');G.list=c.photos;G.i=0;var u=BL[bkey(c.brand)];
    var big=c.photos.length?'<img class="cv" id="gBig" src="'+esc(c.photos[0].full)+'" alt="'+esc(t)+'" decoding="async">':(u?'<img class="lg" src="/'+esc(u)+'" alt="'+esc(c.brand)+'">':'<span class="mono" style="color:#fff;font:800 60px var(--display)">'+esc(mono(c.brand))+'</span>');
    var th=c.photos.length>1?'<div class="th" id="gTh">'+c.photos.map(function(p,k){return '<button type="button" data-g="'+k+'" aria-label="Foto '+(k+1)+'"'+(k===0?' aria-current="true"':'')+'><img src="'+esc(p.thumb)+'" alt="" loading="lazy"></button>'}).join('')+'</div>':'';
    var sp=[['Ano',c.year||'—'],['Quilómetros',c.km!=null?num(c.km)+' km':'—'],['Combustível',c.fuel||'—'],['Cor',c.color||'—']];
    v.innerHTML='<div class="crumb"><a href="/carros.html" data-back="1">← Todos os anúncios</a></div><div class="det"><div>'+
      '<div class="gal"><div class="big" id="gMain">'+big+(c.photos.length>1?'<button class="nv l" type="button" id="gPrev" aria-label="Anterior">‹</button><button class="nv r" type="button" id="gNext" aria-label="Seguinte">›</button>':'')+'</div>'+th+'</div>'+
      (c.description?'<div class="box" style="margin-top:16px"><h3>Descrição</h3><div class="desc notranslate" data-no-i18n>'+esc(c.description).replace(/\n/g,'<br>')+'</div></div>':'')+'</div>'+
      '<div style="display:grid;gap:16px"><div class="box"><h1>'+esc(c.brand+' '+c.model)+'</h1>'+(c.version?'<div class="sub">'+esc(c.version)+'</div>':'')+'<div class="price">'+eur(c.price)+'</div>'+
      '<div class="specs">'+sp.map(function(s){return '<div><small>'+esc(s[0])+'</small><b>'+esc(s[1])+'</b></div>'}).join('')+'</div>'+
      '<div class="stand"><div class="av">'+esc(mono(c.stand.name))+'</div><div><b>'+esc(c.stand.name)+'</b><br><span style="color:var(--muted);font-size:13px">'+esc(c.stand.city||'Portugal')+'</span><br><a href="/carros.html?stand='+esc(c.stand.id)+'" data-stand="'+esc(c.stand.id)+'">Ver '+c.stand.ads+(c.stand.ads===1?' anúncio deste stand':' anúncios deste stand')+'</a></div></div>'+
      (c.stand.hasPhone?'<button class="btn p" type="button" id="bPhone">Ver telefone</button>':'')+
      '<div class="acts"><button class="btn g" type="button" id="bShare" style="height:38px">Partilhar</button><button class="btn g" type="button" id="bRep" style="height:38px">Denunciar anúncio</button></div><div id="repBox"></div></div>'+
      '<div class="box" id="ctBox"><h3>Enviar mensagem ao stand</h3><form class="ct" id="ct" novalidate><input name="name" placeholder="O seu nome" maxlength="80" autocomplete="name" aria-label="O seu nome" required><input name="email" type="email" placeholder="Email" maxlength="160" autocomplete="email" aria-label="Email"><input name="phone" type="tel" placeholder="Telemóvel (opcional)" maxlength="30" autocomplete="tel" aria-label="Telemóvel"><textarea name="message" maxlength="800" aria-label="Mensagem" required>Olá, tenho interesse no '+esc(t)+'. Ainda está disponível?</textarea><input class="hp" name="hp" tabindex="-1" autocomplete="off" aria-hidden="true"><label class="cons"><input type="checkbox" name="consent"> <span>Aceito que o stand receba os meus dados para me responder sobre este anúncio.</span></label><div id="ctMsg" role="status"></div><button class="btn o" type="submit" id="ctGo">Enviar mensagem</button></form></div></div></div>';
    setMeta(t+' · '+eur(c.price)+' · NEXORA AUTO',t+', '+(c.year||'')+', '+num(c.km||0)+' km, '+(c.fuel||'')+'. '+eur(c.price)+' no stand '+c.stand.name+(c.stand.city?' ('+c.stand.city+')':'')+'.');
    var ld=D.createElement('script');ld.type='application/ld+json';ld.id='ldj';ld.textContent=JSON.stringify({'@context':'https://schema.org','@type':'Car',name:t,brand:{'@type':'Brand',name:c.brand},model:c.model,vehicleModelDate:String(c.year||''),mileageFromOdometer:{'@type':'QuantitativeValue',value:c.km||0,unitCode:'KMT'},fuelType:c.fuel||undefined,color:c.color||undefined,image:c.photos[0]?'https://nexora-auto.com'+c.photos[0].full:undefined,offers:{'@type':'Offer',price:c.price,priceCurrency:'EUR',availability:'https://schema.org/InStock',seller:{'@type':'AutoDealer',name:c.stand.name}}}).replace(/</g,'\\u003c');
    var o=$('ldj');if(o)o.remove();D.head.appendChild(ld);
    wireDetail(c,t);
  });
}
function wireDetail(c,t){
  var ph=$('bPhone');
  if(ph)ph.onclick=function(){ph.disabled=true;api('public-phone',{body:{id:c.id}}).then(function(r){ph.disabled=false;if(r.ok&&r.j.phone){var p=String(r.j.phone).replace(/[^\d+ ]/g,'');var a=D.createElement('a');a.className='btn p';a.href='tel:'+p.replace(/ /g,'');a.textContent='📞 '+p;ph.parentNode.replaceChild(a,ph)}else{ph.textContent=r.s===429?'Demasiados pedidos. Tente mais tarde.':'Telefone indisponível'}})};
  $('bShare').onclick=function(){var url=location.href;if(navigator.share){navigator.share({title:t,url:url}).catch(function(){})}else if(navigator.clipboard){navigator.clipboard.writeText(url).then(function(){$('bShare').textContent='Ligação copiada ✓'},function(){})}};
  $('bRep').onclick=function(){
    var b=$('repBox');if(b.firstChild){b.innerHTML='';return}
    b.innerHTML='<form class="ct" id="rep" novalidate><input name="r" maxlength="300" placeholder="Motivo (ex.: preço falso, já vendido)" aria-label="Motivo"><button class="btn g" type="submit" style="height:38px">Enviar denúncia</button><div id="repM" role="status"></div></form>';
    $('rep').onsubmit=function(e){e.preventDefault();var r=this.r.value.trim();if(r.length<3){$('repM').innerHTML='<div class="msg er">Indique o motivo.</div>';return}api('public-report',{body:{id:c.id,reason:r}}).then(function(x){$('repM').innerHTML=x.ok?'<div class="msg ok">Obrigado. Vamos analisar o anúncio.</div>':'<div class="msg er">'+esc(x.j.error||'Erro.')+'</div>'})};
  };
  $('ct').onsubmit=function(e){
    e.preventDefault();var f=this,m=$('ctMsg'),go=$('ctGo');
    var body={id:c.id,name:f.name.value.trim(),email:f.email.value.trim(),phone:f.phone.value.trim(),message:f.message.value.trim(),consent:f.consent.checked,hp:f.hp.value};
    function er(x){m.innerHTML='<div class="msg er">'+esc(x)+'</div>'}
    if(body.name.length<2)return er('Indique o seu nome.');
    if(!body.email&&body.phone.replace(/\D/g,'').length<6)return er('Indique um email ou telemóvel para o stand lhe responder.');
    if(body.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email))return er('Email inválido.');
    if(body.message.length<5)return er('Escreva a sua mensagem.');
    if(!body.consent)return er('Tem de aceitar que o stand receba os seus dados para lhe responder.');
    go.disabled=true;m.innerHTML='';
    api('public-contact',{body:body}).then(function(r){go.disabled=false;if(r.ok){$('ctBox').innerHTML='<h3>Mensagem enviada ✓</h3><div class="msg ok">O stand '+esc(c.stand.name)+' recebeu o seu pedido e vai contactá-lo em breve.</div>'}else er(r.j.error||'Não foi possível enviar. Tente novamente.')});
  };
  var big=$('gMain');if(big){big.onclick=function(e){if(e.target.closest('.nv'))return;lbOpen()}}
  var pv=$('gPrev'),nx=$('gNext');if(pv)pv.onclick=function(e){e.stopPropagation();gshow(G.i-1)};if(nx)nx.onclick=function(e){e.stopPropagation();gshow(G.i+1)};
}

/* ---------- eventos ---------- */
function route(){var id=readUrl();fillControls();if(id){showDetail(id)}else{showList();load()}}
D.addEventListener('click',function(e){
  var t=e.target;
  var a=t.closest&&t.closest('a.card');if(a){e.preventDefault();W.__fromList=true;history.pushState(null,'','/carros.html?id='+a.getAttribute('data-id'));route();return}
  var bk=t.closest&&t.closest('[data-back]');if(bk){e.preventDefault();if(W.__fromList){W.__fromList=false;history.back()}else{history.pushState(null,'','/carros.html');route()}return}
  var st=t.closest&&t.closest('[data-stand]');if(st){e.preventDefault();Q.stand=st.getAttribute('data-stand');Q.page=1;history.pushState(null,'','/carros.html?'+qs());route();return}
  var g=t.closest&&t.closest('#gTh button');if(g){gshow(parseInt(g.getAttribute('data-g'),10));return}
  var p=t.closest&&t.closest('#pg button[data-p]');if(p&&!p.disabled){Q.page=parseInt(p.getAttribute('data-p'),10);syncUrl(false);load();scrollTo({top:$('listView').offsetTop-70,behavior:'smooth'});return}
  var ch=t.closest&&t.closest('#fF .chip');if(ch){Q.fuel=ch.getAttribute('aria-pressed')==='true'?'':ch.getAttribute('data-v');apply(true);return}
});
$('qs').onsubmit=function(e){e.preventDefault();Q.q=$('qQ').value.trim();Q.brand=$('qB').value;Q.max=$('qM').value;apply(true);$('listView').scrollIntoView({behavior:'smooth'})};
$('fB').onchange=function(){Q.brand=this.value;apply(true)};
$('fC').onchange=function(){Q.city=this.value;apply(true)};
$('sSort').onchange=function(){Q.sort=this.value;apply(true)};
['fMin:min','fMax:max','fY:ymin','fK:kmax'].forEach(function(x){var p=x.split(':'),el=$(p[0]),tm=null;el.oninput=function(){clearTimeout(tm);tm=setTimeout(function(){var v=parseInt(el.value,10);Q[p[1]]=v>=0?String(v):'';apply(false)},450)}});
$('fClear').onclick=function(){Q={brand:'',city:'',fuel:'',min:'',max:'',ymin:'',kmax:'',q:'',sort:'recent',page:1,stand:''};apply(true)};
$('fToggle').onclick=function(){$('side').classList.toggle('on')};
$('lbX').onclick=function(){$('lb').classList.remove('on')};$('lbL').onclick=function(){lbStep(-1)};$('lbR').onclick=function(){lbStep(1)};
$('lb').onclick=function(e){if(e.target===this)this.classList.remove('on')};
D.addEventListener('keydown',function(e){if(!$('lb').classList.contains('on'))return;if(e.key==='Escape')$('lb').classList.remove('on');if(e.key==='ArrowLeft')lbStep(-1);if(e.key==='ArrowRight')lbStep(1)});
W.addEventListener('popstate',route);
route();
})();

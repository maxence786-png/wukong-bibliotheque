const CATEGORIES = [
  ["Combat","Attaques, défenses, esquives","⚔"],["Projections","Déséquilibres, balayages, chutes","↗"],
  ["Clés articulaires","Poignets, coudes, épaules","⌁"],["Taolu","Formes et enchaînements","☯"],
  ["Fondamentaux","Postures, poings, jambes, blocages","✦"],["Exercices techniques","Coordination et répétitions","◈"],
  ["Échauffement","Activation et préparation articulaire","♨"],["Préparation physique","Force, endurance, explosivité","◉"],
  ["Souplesse","Étirements et amplitudes","〰"],["Mobilité","Hanches, épaules, chevilles","⟳"],
  ["Applications martiales","Travail à deux et mises en situation","✣"],["Armes traditionnelles","Bâton, sabre, épée","刀"]
];
const DB_NAME = "wukong-local-v1", STORE = "techniques", DOC_STORE = "documents";
let db, currentView = "home", activeCategory = "", batchQueue = [];

function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,2);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE))d.createObjectStore(STORE,{keyPath:"id"});if(!d.objectStoreNames.contains(DOC_STORE))d.createObjectStore(DOC_STORE,{keyPath:"id"});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function tx(mode="readonly"){return db.transaction(STORE,mode).objectStore(STORE);}
function docTx(mode="readonly"){return db.transaction(DOC_STORE,mode).objectStore(DOC_STORE);}
const allDocs=()=>new Promise((res,rej)=>{const r=docTx().getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
const saveDoc=d=>new Promise((res,rej)=>{const r=docTx("readwrite").put(d);r.onsuccess=()=>res(d);r.onerror=()=>rej(r.error);});
const allTech=()=>new Promise((res,rej)=>{const r=tx().getAll();r.onsuccess=()=>res(r.result.sort((a,b)=>b.createdAt-a.createdAt));r.onerror=()=>rej(r.error);});
const saveTech=t=>new Promise((res,rej)=>{const r=tx("readwrite").put(t);r.onsuccess=()=>res(t);r.onerror=()=>rej(r.error);});
const deleteTech=id=>new Promise((res,rej)=>{const r=tx("readwrite").delete(id);r.onsuccess=()=>res();r.onerror=()=>rej(r.error);});
const $=s=>document.querySelector(s);
const escapeHTML=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600);}
function go(view){currentView=view;document.querySelectorAll(".view").forEach(v=>v.classList.remove("active"));$("#"+view+"View").classList.add("active");document.querySelectorAll(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.view===view));$("#crumb").textContent=({home:"Accueil",library:"Bibliothèque",favorites:"Favoris",add:"Ajouter",detail:"Fiche technique",storage:"Stockage",documents:"Documents fédéraux"}[view]||view);window.scrollTo(0,0);if(view==="library")renderLibrary();if(view==="favorites")renderFavorites();if(view==="storage")renderStorage();if(view==="documents")renderDocuments();}
function categorySetup(){const html=CATEGORIES.map(c=>`<option value="${escapeHTML(c[0])}">${escapeHTML(c[0])}</option>`).join("");$("#formCategory").innerHTML=html;$("#categoryFilter").innerHTML='<option value="">Toutes les catégories</option>'+html;$("#categoryGrid").innerHTML=CATEGORIES.map(c=>`<button class="category-card" data-category="${escapeHTML(c[0])}"><span class="category-arrow">↗</span><div class="category-icon">${c[2]}</div><b>${escapeHTML(c[0])}</b><small>${escapeHTML(c[1])}</small></button>`).join("");}
async function setupDocumentOptions(){const docs=await allDocs();const select=$("#sourceDocumentSelect");if(select)select.innerHTML='<option value="">Aucun document associé</option>'+docs.map(d=>`<option value="${escapeHTML(d.id)}">${escapeHTML(d.federation)} · ${escapeHTML(d.title)}</option>`).join("");}
function card(t){const thumb=t.media?.find(m=>m.type.startsWith("image/"));const bg=thumb?`style="background-image:url('${URL.createObjectURL(thumb.blob)}')"`:"";return `<article class="tech-card" data-open="${t.id}"><div class="tech-thumb ${thumb?"photo":""}" ${bg}>${thumb?"":(CATEGORIES.find(c=>c[0]===t.category)?.[2]||"武")}<span class="kind">${t.media?.length?`${t.media.length} média(s)`:"Fiche technique"}</span></div><div class="tech-info"><h3>${escapeHTML(t.name)}</h3><p>${escapeHTML(t.category)} · ${escapeHTML(t.chinese||t.pinyin||"Nom chinois à compléter")}</p><div class="tech-meta"><span class="difficulty">${escapeHTML(t.difficulty)}</span><button class="fav-btn ${t.favorite?"on":""}" data-fav="${t.id}" aria-label="Favori">${t.favorite?"★":"☆"}</button></div></div></article>`;}
async function renderHome(){const items=await allTech();$("#recentGrid").innerHTML=items.length?items.slice(0,3).map(card).join(""):'<div class="empty"><b>La bibliothèque commence ici.</b>Ajoute ta première technique pour créer le répertoire Wukong.</div>';$("#categoryCount").textContent=`${CATEGORIES.length} catégories`;}
async function renderLibrary(){const items=await allTech();const q=$("#searchInput").value.toLowerCase();const cat=$("#categoryFilter").value;const diff=$("#difficultyFilter").value;const filtered=items.filter(t=>(!cat||t.category===cat)&&(!diff||t.difficulty===diff)&&(!q||[t.name,t.chinese,t.pinyin,t.description,t.steps,t.objectives,t.technicalCues,t.commonMistakes,t.equipment,t.tags?.join(" "),t.category,t.sourceGrade,t.sourceFederation,t.sourceDocumentTitle].join(" ").toLowerCase().includes(q)));$("#resultMeta").textContent=`${filtered.length} technique(s)`;$("#libraryGrid").innerHTML=filtered.length?filtered.map(card).join(""):'<div class="empty"><b>Aucun résultat.</b>Essaie un autre terme ou ajoute une fiche.</div>';}
async function renderFavorites(){const items=(await allTech()).filter(t=>t.favorite);$("#favoritesGrid").innerHTML=items.length?items.map(card).join(""):'<div class="empty"><b>Aucun favori pour le moment.</b>Utilise l’étoile sur une fiche pour la retrouver ici.</div>';}
async function editTechnique(id){
 const t=(await allTech()).find(x=>x.id===id);if(!t)return;go("add");const f=$("#techForm");f.dataset.editId=id;
 for(const key of ["name","chinese","pinyin","category","difficulty","description","steps","sourceUrl","sourceFederation","sourceGrade","sourceDocument","sourcePage"]){const field=f.elements.namedItem(key);if(field)field.value=t[key]??"";}
 f.elements.tags.value=(t.tags||[]).join(", ");$("#analysisFeedback").textContent="Modification de la fiche. Les médias existants sont conservés ; les nouveaux fichiers seront ajoutés.";$("#pasteSourceText").value="";f.scrollIntoView({behavior:"smooth",block:"start"});
}
async function openDetail(id){const t=(await allTech()).find(x=>x.id===id);if(!t)return;go("detail");const media=(t.media||[]).map((m,i)=>{const url=URL.createObjectURL(m.blob);return `<div class="media-item">${m.type.startsWith("video/")?`<video controls preload="metadata" src="${url}"></video>`:`<img src="${url}" alt="Média ${i+1}" loading="lazy">`}<small>${escapeHTML(m.name)}</small></div>`;}).join("");$("#detailContent").innerHTML=`<div class="detail-head"><div class="eyebrow">${escapeHTML(t.category)} · ${escapeHTML(t.difficulty)}</div><h1>${escapeHTML(t.name)}</h1><div class="pinyin">${escapeHTML(t.chinese||"")}${t.chinese&&t.pinyin?" · ":""}${escapeHTML(t.pinyin||"")}</div><p>${escapeHTML(t.description||"Aucune description renseignée.")}</p><div class="detail-tags">${(t.tags||[]).map(x=>`<span class="tag">${escapeHTML(x)}</span>`).join("")}</div></div><div class="detail-panel"><h3>Déroulement et consignes</h3><p>${escapeHTML(t.steps||"Aucune étape renseignée. Tu peux compléter cette fiche ultérieurement.")}</p></div><div class="detail-panel"><h3>Médias enregistrés sur cet appareil (${t.media?.length||0})</h3>${media?`<div class="media-list">${media}</div>`:'<p>Aucun fichier local. Ajoute une vidéo ou une photo pour la conserver hors ligne.</p>'}</div><div class="detail-panel"><h3>Source originale</h3>${t.sourceUrl?`<a class="source-link" href="${escapeHTML(t.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(t.sourceUrl)}</a>`:"<p>Aucune source externe renseignée.</p>"}${t.sourceFederation||t.sourceDocumentTitle?`<div class="source-reference"><b>Référence documentaire</b><br>${escapeHTML(t.sourceFederation||"")} · ${escapeHTML(t.sourceDocumentTitle||"")}<br>${escapeHTML(t.sourceGrade||"")}${t.sourcePage?` · page ${escapeHTML(t.sourcePage)}`:""}</div>`:""}</div><div class="form-actions"><button class="secondary-btn" id="deleteBtn">Supprimer la fiche</button><button class="secondary-btn" id="editDetail">Modifier la fiche</button><button class="primary-btn" id="favoriteDetail">${t.favorite?"Retirer des favoris":"Ajouter aux favoris"}</button></div>`;$("#deleteBtn").onclick=async()=>{if(confirm("Supprimer cette fiche et ses médias locaux ?")){await deleteTech(id);toast("Fiche supprimée");go("library");}};$("#editDetail").onclick=()=>editTechnique(id);$("#favoriteDetail").onclick=async()=>{t.favorite=!t.favorite;await saveTech(t);openDetail(id);};}
async function toggleFavorite(id){const t=(await allTech()).find(x=>x.id===id);if(!t)return;t.favorite=!t.favorite;await saveTech(t);if(currentView==="library")renderLibrary();else if(currentView==="favorites")renderFavorites();else renderHome();}
async function handleSubmit(e){
 e.preventDefault();const f=e.currentTarget,fd=new FormData(f),editId=f.dataset.editId||"";
 const all=await allTech(),existing=all.find(t=>t.id===editId),name=String(fd.get("name")||"").trim(),category=String(fd.get("category")||"");
 const normalize=s=>String(s||"").normalize("NFD").replace(/[\\u0300-\\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
 const duplicate=all.find(t=>t.id!==editId&&normalize(t.name)===normalize(name)&&t.category===category);
 if(duplicate&&!confirm("Une fiche de même nom existe déjà dans cette catégorie (« "+duplicate.name+" »). Enregistrer malgré tout ?"))return;
 const selectedDoc=(await allDocs()).find(d=>d.id===fd.get("sourceDocument"));
 const media=[...(existing?.media||[]),...[...f.elements.media.files].map(file=>({name:file.name,type:file.type,blob:file}))];
 const record={...(existing||{}),id:editId||crypto.randomUUID(),name,chinese:String(fd.get("chinese")||"").trim(),pinyin:String(fd.get("pinyin")||"").trim(),category,difficulty:fd.get("difficulty"),description:String(fd.get("description")||"").trim(),steps:String(fd.get("steps")||"").trim(),tags:String(fd.get("tags")||"").split(",").map(x=>x.trim()).filter(Boolean),sourceUrl:String(fd.get("sourceUrl")||"").trim(),sourceFederation:fd.get("sourceFederation"),sourceGrade:String(fd.get("sourceGrade")||"").trim(),sourceDocument:fd.get("sourceDocument"),sourceDocumentTitle:selectedDoc?.title||"",sourcePage:String(fd.get("sourcePage")||"").trim(),media,favorite:existing?.favorite||false,createdAt:existing?.createdAt||Date.now(),updatedAt:Date.now(),syncStatus:existing?.syncStatus||"local-only"};
 await saveTech(record);f.reset();delete f.dataset.editId;toast(existing?"Fiche mise à jour":"Fiche enregistrée sur cet appareil");go("library");
}

const SEED_DOCS=[
{id:"ffkda-csdge-2026",federation:"FFKDA",title:"Réglementation CSDGE technique 2026-2027",discipline:"Wushu – filières Neijia et Waijia",year:"2026-2027",pages:132,summary:"Référentiel des grades Wushu. La filière WAIJIA (externe) commence dans le document autour de la page 58 ; les épreuves Waijia sont détaillées notamment aux pages 59 à 82."},
{id:"ffaemc-kungfu-2025",federation:"FFAEMC",title:"Règlement spécifique Kungfu",discipline:"Kungfu – Wai Jia",year:"Septembre 2025",pages:15,summary:"Règlement des Duan Kungfu : Taolu, Fang Fa, Gong Fang et combat Sanshou. Le 1er Duan est présenté notamment aux pages 4 et 5."},
{id:"ffaemc-taolu-2022",federation:"FFAEMC",title:"Règlement spécifique Wushu sportif Taolu",discipline:"Wushu sportif – Taolu",year:"Novembre 2022",pages:48,summary:"Référentiel Taolu interne et externe. Le 1er Duan interne présente Jibengong, Zuhelianxi, Taolu, Gong Fang et Tuishou aux pages 4 et 5."}
];
const SOURCE_EXTRACTS=[
{federation:"FFKDA",document:"CSDGE technique 2026-2027",grade:"2e Dan WAIJIA",page:61,name:"Xie bu an zhang",pinyin:"Xie bu an zhang",category:"Fondamentaux",description:"Position assise et pousser avec la paume vers le bas.",steps:"Position assise (Xie bu).\nPousser avec la paume vers le bas (an zhang)."},
{federation:"FFKDA",document:"CSDGE technique 2026-2027",grade:"2e Dan WAIJIA",page:61,name:"Hou ce chuai tui",pinyin:"Hou ce chuai tui",category:"Combat",description:"Coup de pied latéral retourné.",steps:"Technique de jambe retournée : coup de pied latéral retourné."},
{federation:"FFKDA",document:"CSDGE technique 2026-2027",grade:"2e Dan WAIJIA",page:61,name:"Qian sao tui",pinyin:"Qian sao tui",category:"Projections",description:"Balayage avant.",steps:"Balayage avant (Qian sao tui). La fiche technique détaillée reste à compléter par l'instructeur."},
{federation:"FFKDA",document:"CSDGE technique 2026-2027",grade:"2e Dan WAIJIA – techniques de bâton",page:61,name:"Pi Gun",pinyin:"Pi Gun",category:"Armes traditionnelles",description:"Coup du haut vers le bas avec l'idée de frapper pour diviser ou fendre.",steps:"Frappe descendante du bâton, du haut vers le bas."},
{federation:"FFKDA",document:"CSDGE technique 2026-2027",grade:"2e Dan WAIJIA – techniques de bâton",page:61,name:"Liao Gun",pinyin:"Liao Gun",category:"Armes traditionnelles",description:"Coup du bas vers le haut avec l'idée de soulever.",steps:"Frappe remontante du bâton, du bas vers le haut."},
{federation:"FFAEMC",document:"Règlement spécifique Kungfu – septembre 2025",grade:"1er Duan – UV 3 Gong Fang",page:4,name:"Gong Fang – défense et riposte",pinyin:"Gong Fang",category:"Applications martiales",description:"Épreuve fondée sur un système d'attaques et de défenses variées et codifiées entre deux candidats.",steps:"Les attaques sont annoncées par les juges et exécutées au signal.\nLes défenses sont libres et contrôlées.\nLes défenses doivent comporter au minimum deux ripostes."},
{federation:"FFAEMC",document:"Règlement spécifique Wushu sportif Taolu – novembre 2022",grade:"1er Duan interne – UV 4",page:5,name:"Chongquan",pinyin:"Chongquan",category:"Combat",description:"Coup de poing direct, cité parmi les attaques désignées du Gong Fang Ji Shu.",steps:"Attaque désignée : coup de poing direct. La défense et l'application sont à documenter selon la pratique de l'école."},
{federation:"FFAEMC",document:"Règlement spécifique Wushu sportif Taolu – novembre 2022",grade:"1er Duan interne – UV 4",page:5,name:"Dian Tui",pinyin:"Dian Tui",category:"Combat",description:"Coup de pied direct, cité parmi les attaques désignées du Gong Fang Ji Shu.",steps:"Attaque désignée : coup de pied direct. La défense et l'application sont à documenter selon la pratique de l'école."}
];
function prefillExtract(index){const x=SOURCE_EXTRACTS[index];if(!x)return;go("add");$("[name=name]").value=x.name;$("[name=pinyin]").value=x.pinyin;$("[name=category]").value=x.category;$("[name=difficulty]").value="À déterminer";$("[name=description]").value=x.description;$("[name=steps]").value=x.steps;$("[name=sourceFederation]").value=x.federation;$("[name=sourceGrade]").value=x.grade;$("[name=sourcePage]").value=x.page;const docs=allDocs().then(list=>{const match=list.find(d=>d.federation===x.federation&&d.title.toLowerCase().includes(x.federation==="FFKDA"?"csdge":x.document.toLowerCase().includes("kungfu")?"kungfu":"taolu"));if(match)$("[name=sourceDocument]").value=match.id;});$("#analysisFeedback").textContent="Extrait de référentiel prérempli. Le nom, la description et la référence proviennent du document ; complète la technique selon les enseignements Wukong avant validation.";$("#pasteSourceText").value="";}
async function seedDocs(){const docs=await allDocs();for(const d of SEED_DOCS)if(!docs.some(x=>x.id===d.id))await saveDoc({...d,file:null,createdAt:Date.now()});}
async function renderDocuments(){const docs=await allDocs();$("#documentsList").innerHTML=docs.map(d=>`<article class="document-card"><div class="eyebrow">${escapeHTML(d.federation)}</div><h3>${escapeHTML(d.title)}</h3><div class="document-meta"><span>${escapeHTML(d.year)}</span><span>${d.pages?d.pages+" pages":"PDF"}</span><span>${escapeHTML(d.discipline||"")}</span></div><p>${escapeHTML(d.summary||"")}</p><p class="document-status">${d.file?"PDF enregistré sur cet appareil":"PDF à importer sur cet appareil"}</p><div class="document-actions">${d.file?`<button class="secondary-btn" data-open-doc="${escapeHTML(d.id)}">Consulter le PDF</button>`:""}<label class="secondary-btn">${d.file?"Remplacer le PDF":"Importer le PDF"}<input type="file" accept="application/pdf,.pdf" data-doc-file="${escapeHTML(d.id)}"></label></div></article>`).join("");const q=($("#extractSearch")?.value||"").toLowerCase();const found=SOURCE_EXTRACTS.map((x,i)=>({...x,index:i})).filter(x=>!q||[x.name,x.pinyin,x.description,x.steps,x.grade,x.category,x.document,x.federation].join(" ").toLowerCase().includes(q));$("#extractMeta").textContent=found.length+" extrait(s) visibles · "+SOURCE_EXTRACTS.length+" référence(s) intégrée(s)";$("#sourceExtracts").innerHTML=found.map(x=>`<article class="extract-card"><span class="extract-source">${escapeHTML(x.federation)} · ${escapeHTML(x.document)} · p. ${x.page}</span><h3>${escapeHTML(x.name)}</h3><p>${escapeHTML(x.description)}</p><small>${escapeHTML(x.grade)} · ${escapeHTML(x.category)}</small><button class="secondary-btn" data-prefill-extract="${x.index}">Préparer une fiche →</button></article>`).join("")||"<div class=empty>Aucun extrait correspondant.</div>";await setupDocumentOptions();}
async function attachDocumentFile(id,file){if(!file)return;if(file.type!=="application/pdf"&&!file.name.toLowerCase().endsWith(".pdf")){toast("Choisis un fichier PDF");return;}const d=(await allDocs()).find(x=>x.id===id);if(!d)return;d.file={name:file.name,type:file.type||"application/pdf",blob:file};d.updatedAt=Date.now();await saveDoc(d);toast("PDF enregistré sur cet appareil");renderDocuments();}
async function openDocument(id){const d=(await allDocs()).find(x=>x.id===id);if(!d?.file?.blob){toast("Importe d'abord le PDF sur cet appareil");return;}const url=URL.createObjectURL(d.file.blob);const view=$("#documentsList");view.innerHTML=`<div class="document-card" style="grid-column:1/-1"><button class="back-btn" id="backToDocs">← Retour aux documents</button><h3>${escapeHTML(d.title)}</h3><p>${escapeHTML(d.federation)} · ${escapeHTML(d.year)}</p><p><a class="pdf-open-link" href="${url}" target="_blank" rel="noopener">Ouvrir le PDF dans un nouvel onglet</a></p><iframe class="pdf-viewer" title="${escapeHTML(d.title)}" src="${url}"></iframe></div>`;$("#backToDocs").onclick=renderDocuments;}
async function addNewDocument(){const title=$("#newDocTitle").value.trim(),file=$("#newDocFile").files[0];if(!title||!file){toast("Renseigne un titre et sélectionne un PDF");return;}const d={id:crypto.randomUUID(),title,federation:$("#newDocFederation").value,discipline:$("#newDocDiscipline").value.trim(),year:$("#newDocYear").value.trim(),pages:null,summary:"Document ajouté par l'instructeur.",file:{name:file.name,type:file.type||"application/pdf",blob:file},createdAt:Date.now()};await saveDoc(d);$("#newDocTitle").value=$("#newDocDiscipline").value=$("#newDocYear").value=$("#newDocFile").value="";toast("Document ajouté");renderDocuments();}

function batchStem(n){return String(n).replace(/\.[^.]+$/,"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/(?:[_ .-](description|descriptif|fiche|muse|transcription|texte))$/i,"").replace(/[^a-z0-9]+/g," ").trim();}
function batchMartial(raw){
 let lines=String(raw||"").replace(/\r/g,"").split("\n").map(x=>x.trim()).filter(Boolean),out=[],skip=false;
 for(const line of lines){
  if(/^(description|résumé|resume|présentation|presentation) (de la )?vidéo\s*[:：-]?\s*$/i.test(line)||/^(métadonnées|metadonnees) instagram/i.test(line)){skip=true;continue;}
  if(/^(technique|nom|clé|cle|projection|déroulement|deroulement|étapes|etapes|application martiale|principe|mécanique|mecanique|saisie|position|placement|attaque|défense|defense|objectif|objectifs|points clés|points cles|erreurs|corrections|conseils|variante|matériel|materiel)\s*[:：-]?\s*$/i.test(line))skip=false;
  if(skip||/^(https?:\/\/|@[\w.]+|#\w+|instagram|hashtags?|musique|audio|créateur|createur|likes?|commentaires?)\b/i.test(line))continue;
  if(/^(description|résumé|resume|présentation|presentation) (de la )?vidéo\s*[:：-]/i.test(line))continue;
  out.push(line);
 }
 return out.join("\n").trim();
}
function parseBatchText(raw,videoName){
 const text=batchMartial(raw),lines=text.split("\n").filter(Boolean);
 const get=labels=>{const re=new RegExp("^("+labels+")\\s*[:：-]\\s*(.*)$","i"),x=lines.find(v=>re.test(v));return x?x.match(re)[2].trim():"";};
 const name=get("nom|technique|nom de la technique|titre martial")||lines.find(x=>/clé de bras|cle de bras|projection|balayage|saisie|immobilisation|verrouillage/i.test(x)&&x.length<100)||videoName.replace(/\.[^.]+$/,"").replace(/[_-]+/g," ");
 const steps=get("étapes|etapes|déroulement|deroulement|exécution|execution");
 const desc=get("principe martial|mécanique|mecanique|application martiale|description technique|principe");
 const objectives=get("objectifs?|objectif"),cues=get("points clés|points cles|repères techniques|reperes techniques"),mistakes=get("erreurs|erreurs fréquentes|corrections"),equipment=get("matériel|materiel");
 const all=(name+" "+text).toLowerCase();let category="Applications martiales";
 if(/projection|balayage|fauchage|chute/.test(all))category="Projections";else if(/clé de bras|cle de bras|clé articulaire|cle articulaire|poignet|coude|verrouillage/.test(all))category="Clés articulaires";else if(/bâton|baton|sabre|épée|epee/.test(all))category="Armes traditionnelles";else if(/coup de poing|coup de pied|frappe|blocage/.test(all))category="Combat";
 return {name,category,description:desc||objectives||cues,steps,objectives,technicalCues:cues,commonMistakes:mistakes,equipment,text,hasMartial:!!(steps||desc||objectives||cues||mistakes)};
}
function batchFileKey(file){return batchStem(file.name);}
function matchingFile(video,files){const key=batchFileKey(video);let hit=files.find(f=>batchFileKey(f)===key);if(hit)return hit;const tokens=key.split(" ").filter(t=>t.length>2);const ranked=files.map(file=>({file,score:tokens.filter(t=>batchFileKey(file).includes(t)).length})).sort((x,y)=>y.score-x.score);return ranked[0]?.score>=2?ranked[0].file:null;}
async function prepareBatch(){
 const files=[...($("#batchFiles").files||[]),...($("#batchFolder").files||[])];
 const unique=[...new Map(files.map(file=>[file.name+"|"+file.size,file])).values()];
 const videos=unique.filter(file=>file.type.startsWith("video/")||/\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i.test(file.name));
 const pdfs=unique.filter(file=>file.type==="application/pdf"||/\.pdf$/i.test(file.name));
 const texts=unique.filter(file=>/\.(txt|md|json|csv|srt|vtt)$/i.test(file.name));
 batchQueue=[];
 for(const video of videos){
  const pdf=matchingFile(video,pdfs),descriptor=matchingFile(video,texts);let raw="";
  if(descriptor){
   raw=await descriptor.text();
   if(/\.json$/i.test(descriptor.name)){try{const obj=JSON.parse(raw);raw=typeof obj==="string"?obj:Object.entries(obj).map(([k,v])=>k+": "+(typeof v==="string"?v:JSON.stringify(v))).join("\n");}catch(e){}}
  }
  const parsed=parseBatchText(raw,video.name);
  batchQueue.push({id:crypto.randomUUID(),video,pdf,descriptor,parsed,selected:true,museResult:null,sourceUrl:"",imported:false});
 }
 const rows=batchQueue.map(q=>{
  const related=[q.pdf?"PDF : "+q.pdf.name:"",q.descriptor?"Fiche : "+q.descriptor.name:""].filter(Boolean).join(" · ")||"Aucun document associé";
  const status=q.parsed.hasMartial?"Informations textuelles détectées":"Analyse Muse à lancer ou fiche à compléter";
  const cats=CATEGORIES.map(c=>`<option value="${escapeHTML(c[0])}" ${q.parsed.category===c[0]?"selected":""}>${escapeHTML(c[0])}</option>`).join("");
  return `<div class="batch-item" data-batch-row="${q.id}"><input type="checkbox" data-batch="${q.id}" checked><div class="batch-item-main"><b>${escapeHTML(q.video.name)}</b><small>${escapeHTML(related)} · ${Math.round(q.video.size/1048576)} Mo</small><label class="batch-edit-field">Nom de la fiche<input data-edit-name="${q.id}" value="${escapeHTML(q.parsed.name)}"></label><label class="batch-edit-field">Catégorie<select data-edit-category="${q.id}">${cats}</select></label><label class="batch-edit-field">Lien source Instagram / YouTube<input type="url" data-source-url="${q.id}" placeholder="https://…" value="${escapeHTML(q.sourceUrl||"")}"></label><label class="batch-edit-field">Description<textarea data-edit-description="${q.id}" rows="2">${escapeHTML(q.parsed.description||"")}</textarea></label><label class="batch-edit-field">Étapes / déroulement<textarea data-edit-steps="${q.id}" rows="3">${escapeHTML(q.parsed.steps||"")}</textarea></label><small data-batch-status="${q.id}">${status}</small></div></div>`;
 });
 $("#batchProgress").textContent=videos.length+" vidéo(s) · "+pdfs.length+" PDF · "+texts.length+" fiche(s) texte · "+batchQueue.filter(q=>q.pdf||q.descriptor).length+" association(s). Vérifie les rapprochements avant import.";
 $("#batchPreview").innerHTML=rows.join("")||'<div class="empty">Aucune vidéo trouvée dans la sélection.</div>';
 $("#analyzeMuseBtn").disabled=!batchQueue.length;$("#importBatchBtn").disabled=!batchQueue.length;
}
async function analyzeBatchWithMuse(){
 const endpoint=$("#museEndpoint").value.trim();if(!endpoint){toast("Renseigne l'adresse de ton service sécurisé Muse");return;}
 try{new URL(endpoint);}catch(e){toast("Adresse du service invalide");return;}
 localStorage.setItem("wukong-muse-endpoint",endpoint);
 const chosen=batchQueue.filter(q=>$("#batchPreview").querySelector('[data-batch="'+q.id+'"]')?.checked);if(!chosen.length){toast("Sélectionne au moins une vidéo");return;}
 const btn=$("#analyzeMuseBtn");btn.disabled=true;let done=0,errors=0;
 for(const q of chosen){
  $("#batchProgress").textContent="Analyse Muse "+(++done)+"/"+chosen.length+" : "+q.video.name;
  try{
   const fd=new FormData();fd.append("video",q.video,q.video.name);if(q.pdf)fd.append("pdf",q.pdf,q.pdf.name);if(q.descriptor)fd.append("descriptor",q.descriptor,q.descriptor.name);
   fd.append("task","martial_arts_technique_extraction");fd.append("language","fr");fd.append("instructions","Analyse les mouvements réellement visibles. Ignore les descriptions narratives et hashtags Instagram. Extrais uniquement les informations martiales observables. Distingue faits visibles, informations du PDF et hypothèses. Ne devine jamais le nom chinois ni le pinyin. Retourne un JSON avec name, category, difficulty, description, steps, objectives, technicalCues, commonMistakes, equipment, chinese, pinyin, confidence, uncertainties, timestamps et sourceNotes. Laisse vide tout champ non vérifiable.");
   const response=await fetch(endpoint,{method:"POST",body:fd});if(!response.ok)throw Error("Service Muse HTTP "+response.status);
   const result=await response.json();const data=result.technique||result.structured||result;
   if(!data||typeof data!=="object")throw Error("Réponse Muse non structurée");
   q.museResult=data;q.parsed={...q.parsed,...Object.fromEntries(["name","category","difficulty","description","steps","objectives","technicalCues","commonMistakes","equipment","chinese","pinyin"].filter(k=>data[k]!==undefined).map(k=>[k,data[k]])),hasMartial:true,text:q.parsed.text||""};
   const row=$("#batchPreview").querySelector('[data-batch-row="'+q.id+'"]');if(row){const status=row.querySelector('[data-batch-status="'+q.id+'"]');if(status)status.textContent="Analyse Muse terminée"+(data.confidence?" · confiance "+data.confidence:"")+" — vérifie les champs avant import.";const set=(sel,val)=>{const el=row.querySelector(sel);if(el&&val!==undefined&&val!==null)el.value=val;};set('[data-edit-name="'+q.id+'"]',q.parsed.name);set('[data-edit-category="'+q.id+'"]',q.parsed.category);set('[data-edit-description="'+q.id+'"]',q.parsed.description);set('[data-edit-steps="'+q.id+'"]',q.parsed.steps);}
  }catch(e){errors++;console.error(e);}
 }
 $("#batchProgress").textContent="Analyse terminée : "+(chosen.length-errors)+" réussie(s), "+errors+" erreur(s). Les résultats restent à vérifier avant import.";
 btn.disabled=false;
}
async function importBatch(){
 const chosen=batchQueue.filter(q=>!q.imported&&$("#batchPreview").querySelector('[data-batch="'+q.id+'"]')?.checked);
 if(!chosen.length){toast("Aucun élément restant sélectionné");return;}
 const existing=await allTech();let added=0,duplicates=0,errors=0;
 const btn=$("#importBatchBtn");btn.disabled=true;
 for(let i=0;i<chosen.length;i++){
  const q=chosen[i],row=$("#batchPreview").querySelector('[data-batch-row="'+q.id+'"]');
  const p={...q.parsed,
   name:row?.querySelector('[data-edit-name="'+q.id+'"]')?.value.trim()||q.parsed.name||batchStem(q.video.name),
   category:row?.querySelector('[data-edit-category="'+q.id+'"]')?.value||q.parsed.category||"Fondamentaux",
   description:row?.querySelector('[data-edit-description="'+q.id+'"]')?.value.trim()||"",
   steps:row?.querySelector('[data-edit-steps="'+q.id+'"]')?.value.trim()||""};
  q.sourceUrl=row?.querySelector('[data-source-url="'+q.id+'"]')?.value.trim()||"";
  $("#batchProgress").textContent="Import "+(i+1)+"/"+chosen.length+" : "+q.video.name;
  try{
   if(existing.some(t=>batchStem(t.name)===batchStem(p.name)&&t.category===p.category)){
    duplicates++;q.imported=true;
    const status=row?.querySelector('[data-batch-status="'+q.id+'"]');if(status)status.textContent="Ignoré : doublon déjà présent dans la bibliothèque.";
    const check=row?.querySelector('[data-batch="'+q.id+'"]');if(check){check.checked=false;check.disabled=true;}
    continue;
   }
   const media=[{name:q.video.name,type:q.video.type||"video/mp4",blob:q.video,role:"video-original"}];
   if(q.pdf)media.push({name:q.pdf.name,type:"application/pdf",blob:q.pdf,role:"pdf-original"});
   if(q.descriptor)media.push({name:q.descriptor.name,type:q.descriptor.type||"text/plain",blob:q.descriptor,role:"muse-descriptor"});
   const item={id:crypto.randomUUID(),name:p.name,chinese:p.chinese||"",pinyin:p.pinyin||"",category:p.category,difficulty:p.difficulty||"À déterminer",description:p.description,steps:p.steps,objectives:p.objectives||"",technicalCues:p.technicalCues||"",commonMistakes:p.commonMistakes||"",equipment:p.equipment||"",tags:[p.category,"Import V7"],media,sourceType:"Instagram / Muse",sourceDescriptorName:q.descriptor?.name||"",sourceDescriptorText:p.text||"",museAnalysis:q.museResult||null,museConfidence:q.museResult?.confidence||"",museUncertainties:q.museResult?.uncertainties||"",museTimestamps:q.museResult?.timestamps||[],sourceUrl:q.sourceUrl,createdAt:Date.now(),updatedAt:Date.now(),favorite:false,syncStatus:"local-only",validationStatus:q.museResult?"à vérifier":"non analysée",importFingerprint:[q.video.name,q.video.size,q.video.lastModified].join("|")};
   await saveTech(item);existing.push(item);added++;q.imported=true;
   const status=row?.querySelector('[data-batch-status="'+q.id+'"]');if(status)status.textContent="Importé avec succès · fiche à vérifier dans la bibliothèque.";
   const check=row?.querySelector('[data-batch="'+q.id+'"]');if(check){check.checked=false;check.disabled=true;}
  }catch(e){errors++;console.error(e);const status=row?.querySelector('[data-batch-status="'+q.id+'"]');if(status)status.textContent="Échec de l'enregistrement — cet élément pourra être retenté sans reprendre les autres.";}
 }
 $("#batchProgress").textContent="Lot traité : "+added+" importées · "+duplicates+" doublons ignorés · "+errors+" erreurs. Les éléments réussis sont cochés comme terminés ; tu peux retenter uniquement les échecs.";
 toast(added+" élément(s) importé(s)");btn.disabled=!batchQueue.some(q=>!q.imported);await renderHome();
}
function analyzePastedText(){
 const raw=$("#pasteSourceText").value.trim();if(!raw){toast("Colle d'abord un texte à analyser");return;}
 const lines=raw.split(/\\r?\\n/).map(x=>x.trim()).filter(Boolean);
 const val=labels=>{const re=new RegExp("^(?:"+labels.join("|")+")\\\\s*[:：-]\\\\s*(.*)$","i");const line=lines.find(x=>re.test(x));return line?line.match(re)?.[1]?.trim():"";};
 const section=(labels,next)=>{const start=lines.findIndex(x=>new RegExp("^(?:"+labels.join("|")+")\\\\s*[:：-]?\\\\s*$","i").test(x));if(start<0)return "";const out=[];for(let i=start+1;i<lines.length;i++){if(new RegExp("^(?:"+next.join("|")+")\\\\s*[:：-]?\\\\s*$","i").test(lines[i]))break;out.push(lines[i]);}return out.join("\\n").trim();};
 const name=val(["nom","technique","intitulé","intitule"])||lines.find(x=>x.length>2&&!/^(uv|examen|règlement|reglement|page|fédération|federation)/i.test(x))||"";
 const description=val(["description","définition","definition","principe"])||section(["description","définition","definition","principe"],["étapes","etapes","déroulement","deroulement","consignes","objectifs","erreurs","corrections","matériel","materiel"]);
 const steps=val(["étapes","etapes","déroulement","deroulement","consignes","exécution","execution"])||section(["étapes","etapes","déroulement","deroulement","consignes","exécution","execution"],["objectifs","points clés","points cles","erreurs","corrections","matériel","materiel","description"]);
 const chinese=val(["nom chinois","chinois","caractères","caracteres"]),pinyin=val(["pinyin","romanisation"]),grade=val(["grade","niveau","duan","dan"]),page=val(["page"]),difficulty=val(["difficulté","difficulte","niveau technique"]);
 const objectives=val(["objectifs","objectif"])||section(["objectifs","objectif"],["points clés","points cles","erreurs","corrections","matériel","materiel","description","étapes","etapes"]);
 const cues=val(["points clés","points cles","consignes techniques","repères techniques","reperes techniques"]);
 const mistakes=val(["erreurs fréquentes","erreurs frequentes","erreurs","corrections"]),equipment=val(["matériel","materiel","équipement","equipement"]);
 const all=raw.toLowerCase();let category="Fondamentaux";
 if(/projection|balayage|chute|déséquilibr|deséquilibr/.test(all))category="Projections";else if(/clé|clef|articulation|chin.?na|saisie/.test(all))category="Clés articulaires";else if(/taolu|forme codifiée|enchaînement/.test(all))category="Taolu";else if(/bâton|sabre|épée|arme|gun\\b/.test(all))category="Armes traditionnelles";else if(/gong fang|fang fa|self défense|self defense|attaque|défense|defense|sanshou/.test(all))category="Applications martiales";else if(/souplesse|étirement/.test(all))category="Souplesse";else if(/mobilité|mobilite/.test(all))category="Mobilité";else if(/échauffement|echauffement/.test(all))category="Échauffement";else if(/préparation physique|preparation physique|renforcement|endurance/.test(all))category="Préparation physique";
 const set=(selector,value)=>{if(value)$(selector).value=value;};
 set("[name=name]",name);set("[name=chinese]",chinese);set("[name=pinyin]",pinyin);set("[name=description]",description);set("[name=steps]",steps);set("[name=sourceGrade]",grade);set("[name=sourcePage]",page);set("[name=category]",category);
 if(["Débutant","Intermédiaire","Avancé"].includes(difficulty))set("[name=difficulty]",difficulty);
 const extras=[objectives&&"Objectifs : "+objectives,cues&&"Points clés : "+cues,mistakes&&"Erreurs/corrections : "+mistakes,equipment&&"Matériel : "+equipment].filter(Boolean);
 $("#analysisFeedback").textContent="Informations repérées : "+[name&&"nom",description&&"description",steps&&"étapes",objectives&&"objectifs",cues&&"points clés",mistakes&&"erreurs/corrections",equipment&&"matériel"].filter(Boolean).join(", ")+". "+(extras.length?"À reporter dans les notes ou champs complémentaires : "+extras.join(" | "):"Les champs absents restent inchangés. Vérifie le résultat avant l'enregistrement.");
 toast("Analyse terminée : vérifie les champs");
}
async function renderStorage(){const items=await allTech(),docs=await allDocs();let bytes=0;items.forEach(t=>(t.media||[]).forEach(m=>bytes+=m.blob?.size||0));docs.forEach(d=>bytes+=d.file?.blob?.size||0);$("#storageCount").textContent=`${items.length} fiche(s) · ${docs.filter(d=>d.file?.blob).length} PDF importé(s) · ${formatBytes(bytes)} au total`;$("#storageText").textContent="Fiches, documents et médias sont conservés dans le stockage local de ce navigateur. Les données ne sont pas encore synchronisées entre instructeurs.";}
function formatBytes(n){if(n<1024)return n+" o";if(n<1048576)return (n/1024).toFixed(1)+" Ko";return (n/1048576).toFixed(1)+" Mo";}
async function exportBackup(){const items=await allTech();const payload=[];for(const t of items){const copy={...t,media:[]};for(const m of t.media||[]){copy.media.push({name:m.name,type:m.type,data:await blobToDataURL(m.blob)});}payload.push(copy);}const docs=[];for(const d of await allDocs()){const copy={...d};if(d.file?.blob)copy.file={name:d.file.name,type:d.file.type,data:await blobToDataURL(d.file.blob)};docs.push(copy);}const blob=new Blob([JSON.stringify({app:"Wukong Bibliothèque",version:2,exportedAt:new Date().toISOString(),techniques:payload,documents:docs})],{type:"application/json"});downloadBlob(blob,"wukong-sauvegarde.json");toast("Sauvegarde préparée");}
function blobToDataURL(blob){return new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.readAsDataURL(blob);});}
function dataURLtoBlob(url){const [meta,data]=url.split(",");const mime=meta.match(/:(.*?);/)[1];const bin=atob(data);const arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);return new Blob([arr],{type:mime});}
function downloadBlob(blob,name){const a=document.createElement("a");const u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1500);}
async function importBackup(file){
 const obj=JSON.parse(await file.text());if(!Array.isArray(obj.techniques))throw Error("Fichier de sauvegarde invalide");
 const current=await allTech(),ids=new Set(current.map(t=>t.id)),normalize=s=>String(s||"").normalize("NFD").replace(/[\\u0300-\\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();let added=0,skipped=0;
 for(const source of obj.techniques){const t={...source,media:(source.media||[]).map(m=>({...m,blob:m.blob||dataURLtoBlob(m.data)}))};delete t.data;
  if(ids.has(t.id)||current.some(x=>normalize(x.name)===normalize(t.name)&&x.category===t.category)){skipped++;continue;}
  await saveTech(t);ids.add(t.id);current.push(t);added++;
 }
 const docs=await allDocs(),docIds=new Set(docs.map(d=>d.id));let docsAdded=0;
 for(const source of (obj.documents||[])){if(docIds.has(source.id)){skipped++;continue;}const d={...source};if(d.file?.data)d.file={...d.file,blob:dataURLtoBlob(d.file.data)};delete d.data;await saveDoc(d);docIds.add(d.id);docsAdded++;}
 toast("Import : "+added+" fiche(s), "+docsAdded+" document(s) ajouté(s), "+skipped+" doublon(s) ignoré(s).");await renderHome();if(currentView==="library")renderLibrary();if(currentView==="documents")renderDocuments();
}

function bind(){document.addEventListener("click",e=>{const nav=e.target.closest("[data-view]");if(nav){e.preventDefault();go(nav.dataset.view);return;}const cat=e.target.closest("[data-category]");if(cat){activeCategory=cat.dataset.category;$("#categoryFilter").value=activeCategory;go("library");renderLibrary();return;}const fav=e.target.closest("[data-fav]");if(fav){e.stopPropagation();toggleFavorite(fav.dataset.fav);return;}const cardEl=e.target.closest("[data-open]");if(cardEl)openDetail(cardEl.dataset.open);});$("#topAdd").onclick=()=>go("add");$("#exploreBtn").onclick=()=>go("library");$("#techForm").addEventListener("submit",handleSubmit);$("#analyzeTextBtn").onclick=analyzePastedText;$("#prepareBatchBtn").onclick=prepareBatch;$("#analyzeMuseBtn").onclick=analyzeBatchWithMuse;$("#importBatchBtn").onclick=importBatch;$("#museEndpoint").value=localStorage.getItem("wukong-muse-endpoint")||"";$("#batchFiles").addEventListener("change",()=>{$("#batchPreview").innerHTML="";$("#batchProgress").textContent="Fichiers sélectionnés. Clique sur Analyser.";$("#importBatchBtn").disabled=true;});$("#batchFolder").addEventListener("change",()=>{$("#batchPreview").innerHTML="";$("#batchProgress").textContent="Dossier sélectionné. Clique sur Analyser.";$("#importBatchBtn").disabled=true;});$("#addDocumentBtn").onclick=addNewDocument;$("#extractSearch").addEventListener("input",renderDocuments);$("#techForm").addEventListener("reset",()=>delete $("#techForm").dataset.editId);document.addEventListener("change",e=>{const f=e.target.closest("[data-doc-file]");if(f)attachDocumentFile(f.dataset.docFile,f.files[0]);});document.addEventListener("click",e=>{const b=e.target.closest("[data-open-doc]");if(b)openDocument(b.dataset.openDoc);const p=e.target.closest("[data-prefill-extract]");if(p)prefillExtract(Number(p.dataset.prefillExtract));});$("#sourceDocumentSelect").addEventListener("change",async e=>{const d=(await allDocs()).find(x=>x.id===e.target.value);if(d)$("[name=sourceFederation]").value=d.federation;});$("#searchInput").addEventListener("input",renderLibrary);$("#categoryFilter").addEventListener("change",renderLibrary);$("#difficultyFilter").addEventListener("change",renderLibrary);$("#backBtn").onclick=()=>go("library");$("#storageLink").onclick=()=>go("storage");$("#exportBtn").onclick=exportBackup;$("#backupInput").addEventListener("change",async e=>{try{if(e.target.files[0])await importBackup(e.target.files[0]);}catch(err){toast("Impossible d'importer cette sauvegarde");}e.target.value="";});}
function connection(){const online=navigator.onLine;$("#connectionText").textContent=online?"Connecté · stockage local actif":"Hors ligne · bibliothèque locale";$(".sync-state").classList.toggle("online",online);}
async function init(){db=await openDB();await seedDocs();categorySetup();bind();await setupDocumentOptions();connection();window.addEventListener("online",connection);window.addEventListener("offline",connection);await renderHome();if("serviceWorker"in navigator && location.protocol!=="file:"){navigator.serviceWorker.register("./sw.js").catch(()=>{});}if(navigator.storage?.persist){navigator.storage.persist().then(ok=>{if(ok)console.info("Stockage persistant accordé");});}}
init().catch(err=>{console.error(err);toast("Erreur d'initialisation du stockage local");});

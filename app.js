const CATEGORIES = [
  ["Combat","Attaques, défenses, esquives","⚔"],["Projections","Déséquilibres, balayages, chutes","↗"],
  ["Clés articulaires","Poignets, coudes, épaules","⌁"],["Taolu","Formes et enchaînements","☯"],
  ["Fondamentaux","Postures, poings, jambes, blocages","✦"],["Exercices techniques","Coordination et répétitions","◈"],
  ["Échauffement","Activation et préparation articulaire","♨"],["Préparation physique","Force, endurance, explosivité","◉"],
  ["Souplesse","Étirements et amplitudes","〰"],["Mobilité","Hanches, épaules, chevilles","⟳"],
  ["Applications martiales","Travail à deux et mises en situation","✣"],["Armes traditionnelles","Bâton, sabre, épée","刀"]
];
const DB_NAME = "wukong-local-v1", STORE = "techniques", DOC_STORE = "documents", JOB_STORE = "importJobs", CHUNK_STORE = "importChunks";
let db, currentView = "home", activeCategory = "", batchQueue = [], batchAnalysisPauseRequested=false, batchAnalysisRunning=false, activeCardPreview=null, batchQueueFilter="all", batchQueueSearch="", batchReanalysisPreflight=null, returnToTitleReview = false, returnToCategoryReview = false, librarySelectedIds = new Set(), librarySelectionMode = false, libraryVisibleIds = [], qualitySuggestions = new Map();
let pathDraft = [], pathEditingId = "", pathDraftObjectives = {}, pathDraftLevel = "debutant";

function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,4);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE))d.createObjectStore(STORE,{keyPath:"id"});if(!d.objectStoreNames.contains(DOC_STORE))d.createObjectStore(DOC_STORE,{keyPath:"id"});if(!d.objectStoreNames.contains(JOB_STORE))d.createObjectStore(JOB_STORE,{keyPath:"id"});if(!d.objectStoreNames.contains(CHUNK_STORE)){const chunks=d.createObjectStore(CHUNK_STORE,{keyPath:["jobId","role","index"]});chunks.createIndex("byJobRole",["jobId","role"],{unique:false});}};req.onblocked=()=>console.warn("Mise à niveau IndexedDB bloquée : ferme les autres onglets Wukong puis réessaie.");req.onsuccess=()=>{const connection=req.result;connection.onversionchange=()=>{connection.close();console.warn("La base Wukong change de version. Recharge cette page pour continuer.");};resolve(connection);};req.onerror=()=>reject(req.error||new Error("Ouverture du stockage local impossible."));});}
function tx(mode="readonly"){return db.transaction(STORE,mode).objectStore(STORE);}
function docTx(mode="readonly"){return db.transaction(DOC_STORE,mode).objectStore(DOC_STORE);}
function jobTx(mode="readonly"){return db.transaction(JOB_STORE,mode).objectStore(JOB_STORE);}
function committedStoreRequest(storeName,mode,operation){return new Promise((resolve,reject)=>{let transaction,request,result,settled=false;const fail=error=>{if(settled)return;settled=true;reject(error||new Error("Échec de la transaction IndexedDB."));};try{transaction=db.transaction(storeName,mode);request=operation(transaction.objectStore(storeName));}catch(error){fail(error);return;}request.onsuccess=()=>{result=request.result;};request.onerror=()=>fail(request.error);transaction.oncomplete=()=>{if(settled)return;settled=true;resolve(result);};transaction.onerror=()=>fail(transaction.error||request.error);transaction.onabort=()=>fail(transaction.error||request.error||new Error("Transaction IndexedDB annulée."));});}
const allDocs=()=>new Promise((res,rej)=>{const r=docTx().getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
const saveDoc=d=>committedStoreRequest(DOC_STORE,"readwrite",store=>store.put(d)).then(()=>d);
const allTech=()=>new Promise((res,rej)=>{const r=tx().getAll();r.onsuccess=()=>res(r.result.sort((a,b)=>b.createdAt-a.createdAt));r.onerror=()=>rej(r.error);});
const saveTech=t=>committedStoreRequest(STORE,"readwrite",store=>store.put(t)).then(()=>t);
async function saveTechniquesAtomically(items){
 if(!items.length)return;
 await new Promise((resolve,reject)=>{
  let settled=false;const transaction=db.transaction(STORE,"readwrite"),store=transaction.objectStore(STORE);
  for(const item of items)store.put(item);
  const fail=error=>{if(settled)return;settled=true;reject(error||new Error("Enregistrement groupé impossible."));};
  transaction.oncomplete=()=>{if(settled)return;settled=true;resolve();};
  transaction.onerror=()=>fail(transaction.error);
  transaction.onabort=()=>fail(transaction.error||new Error("Enregistrement groupé annulé ; aucune modification partielle conservée."));
 });
}

const deleteTech=id=>committedStoreRequest(STORE,"readwrite",store=>store.delete(id)).then(()=>undefined);
const allJobs=()=>new Promise((res,rej)=>{const r=jobTx().getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
const saveJob=j=>committedStoreRequest(JOB_STORE,"readwrite",store=>store.put(j)).then(()=>j);
const deleteJob=id=>committedStoreRequest(JOB_STORE,"readwrite",store=>store.delete(id)).then(()=>undefined);
function attachStagedImportMeta(job,role,meta){
 if(!job||!meta)return job;
 const stored={...meta,chunked:true,jobId:meta.jobId||job.id,role:meta.role||role};
 if(role==="video"||role==="pdf"||role==="descriptor")job[role]=stored;
 else if(String(role).startsWith("pdf-candidate-")){
  const index=Number(String(role).slice("pdf-candidate-".length));
  if(Number.isInteger(index)&&index>=0){job.pdfCandidates=Array.isArray(job.pdfCandidates)?job.pdfCandidates:[];job.pdfCandidates[index]={...(job.pdfCandidates[index]||{}),name:stored.name,size:stored.size,role,meta:stored};}
 }
 return job;
}
async function recordStagedImportMeta(jobId,role,meta,error=null){
 try{
  const job=(await allJobs()).find(item=>String(item.id)===String(jobId));
  if(!job)return false;
  attachStagedImportMeta(job,role,meta);
  if(error){job.state="interrupted";job.activationState="staging";job.preparationOnly=true;job.lastError="Source temporaire conservée après interruption : "+(error.message||String(error));job.interruptedAt=Date.now();}
  await saveJob(job);return true;
 }catch(recordError){console.warn("Métadonnées de récupération non sauvegardées ; les morceaux restent conservés pour diagnostic.",recordError);return false;}
}
function saveImportChunk(jobId,role,index,blob){return committedStoreRequest(CHUNK_STORE,"readwrite",store=>store.put({jobId,role,index,blob}));}
function calculateChunkPersistenceIntegrity(meta,records=[]){
 const CHUNK_SIZE=1024*1024,total=Number(meta?.size||0),expectedCount=Math.ceil(total/CHUNK_SIZE),ordered=[...records].sort((a,b)=>Number(a.index)-Number(b.index));
 const valid=ordered.length===expectedCount&&ordered.every((item,index)=>Number(item.index)===index&&Number(item.blob?.size||0)===Math.min(CHUNK_SIZE,total-index*CHUNK_SIZE));
 const actualBytes=ordered.reduce((sum,item)=>sum+Number(item.blob?.size||0),0);
 return {ok:valid&&actualBytes===total,expectedCount,actualCount:ordered.length,expectedBytes:total,actualBytes};
}
async function verifyChunkedFilePersistence(meta){
 const records=await committedStoreRequest(CHUNK_STORE,"readonly",store=>store.index("byJobRole").getAll(IDBKeyRange.only([meta.jobId,meta.role])));
 const integrity=calculateChunkPersistenceIntegrity(meta,records);
 if(!integrity.ok)throw new Error("Vérification après enregistrement échouée pour « "+(meta.name||"fichier")+" » : "+integrity.actualCount+"/"+integrity.expectedCount+" morceau(x), "+integrity.actualBytes+"/"+integrity.expectedBytes+" octets. Le lot reste récupérable et ne doit pas être considéré comme complet.");
 return integrity;
}
async function fingerprintBlobInChunks(blob){
 if(!globalThis.crypto?.subtle||typeof TextEncoder==="undefined")return null;
 const CHUNK_SIZE=1024*1024,total=Number(blob.size||0),count=Math.ceil(total/CHUNK_SIZE),parts=[];
 for(let index=0;index<count;index++){
  const bytes=await blob.slice(index*CHUNK_SIZE,Math.min(total,(index+1)*CHUNK_SIZE)).arrayBuffer();
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  parts.push(Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,"0")).join(""));
 }
 const manifest="wukong-sha256-chunks-v1|"+total+"|"+parts.join("|");
 const finalDigest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(manifest));
 return "sha256-chunked-v1:"+Array.from(new Uint8Array(finalDigest),value=>value.toString(16).padStart(2,"0")).join("");
}
async function persistBlobInChunks(blob,meta,jobId,role,onProgress,knownFingerprint=undefined){
 const CHUNK_SIZE=1024*1024,total=Number(blob.size||0),count=Math.ceil(total/CHUNK_SIZE);
 let fingerprint=knownFingerprint===undefined?null:knownFingerprint;const calculateFingerprint=knownFingerprint===undefined;
 try{
  for(let index=0;index<count;index++){
   const part=blob.slice(index*CHUNK_SIZE,Math.min(total,(index+1)*CHUNK_SIZE));
   if(calculateFingerprint&&index===0){try{fingerprint=await fingerprintBlobInChunks(blob);}catch(error){console.warn("Empreinte SHA-256 indisponible ; le fichier reste importable mais son identité ne pourra pas être certifiée.",error);}}
   await saveImportChunk(jobId,role,index,part);
   if(onProgress)onProgress(Math.min(total,(index+1)*CHUNK_SIZE),total);
  }
  if(count===0&&calculateFingerprint){try{fingerprint=await fingerprintBlobInChunks(blob);}catch(error){console.warn("Empreinte SHA-256 indisponible.",error);}}
 }catch(error){const partialMeta={name:meta.name,type:meta.type||blob.type||"application/octet-stream",size:total,lastModified:meta.lastModified||Date.now(),webkitRelativePath:meta.webkitRelativePath||meta.name,chunked:true,jobId,role,fingerprint,fingerprintAlgorithm:fingerprint?"sha256-chunked-v1":null};await recordStagedImportMeta(jobId,role,partialMeta,error);throw error;}
 const persistedMeta={name:meta.name,type:meta.type||blob.type||"application/octet-stream",size:total,lastModified:meta.lastModified||Date.now(),webkitRelativePath:meta.webkitRelativePath||meta.name,chunked:true,jobId,role,fingerprint,fingerprintAlgorithm:fingerprint?"sha256-chunked-v1":null};
 try{await verifyChunkedFilePersistence(persistedMeta);await recordStagedImportMeta(jobId,role,persistedMeta);return persistedMeta;}catch(error){await recordStagedImportMeta(jobId,role,persistedMeta,error);throw error;}
}
async function loadChunkedFile(meta){
 if(!meta?.chunked)return restoreFile(meta);
 const records=await committedStoreRequest(CHUNK_STORE,"readonly",store=>store.index("byJobRole").getAll(IDBKeyRange.only([meta.jobId,meta.role])));
 records.sort((a,b)=>a.index-b.index);
 const integrity=calculateChunkPersistenceIntegrity(meta,records);
 if(!integrity.ok)throw new Error("Fichier temporaire incomplet ou morceaux désordonnés (« "+meta.name+" ») : "+integrity.actualCount+"/"+integrity.expectedCount+" morceau(x), "+integrity.actualBytes+"/"+integrity.expectedBytes+" octets. Les données conservées dans la file n’ont pas été supprimées ; relance une préparation depuis le fichier source si nécessaire.");
 return new File(records.map(item=>item.blob),meta.name,{type:meta.type||"application/octet-stream",lastModified:meta.lastModified||Date.now()});
}
async function deleteImportChunks(jobId,role=null){
 await new Promise((resolve,reject)=>{let settled=false;const transaction=db.transaction(CHUNK_STORE,"readwrite"),store=transaction.objectStore(CHUNK_STORE),range=role?IDBKeyRange.only([jobId,role]):IDBKeyRange.bound([jobId,""],[jobId,"\uffff"]);const request=store.index("byJobRole").openCursor(range);request.onsuccess=()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue();}};request.onerror=()=>{if(!settled){settled=true;reject(request.error);}};transaction.oncomplete=()=>{if(!settled){settled=true;resolve();}};transaction.onerror=()=>{if(!settled){settled=true;reject(transaction.error);}};transaction.onabort=()=>{if(!settled){settled=true;reject(transaction.error);}};});
}
async function storeZipEntryInChunks(entry,meta,jobId,role,maxSize){
 const CHUNK_SIZE=1024*1024;let total=0,index=0,carry=new Uint8Array(0),fingerprintAvailable=!!globalThis.crypto?.subtle;const chunkHashes=[];
 const writePart=async bytes=>{
  total+=bytes.byteLength;if(total>maxSize)throw new Error("Le contenu réel de "+meta.name+" dépasse la limite autorisée. Extraction arrêtée.");
  if(fingerprintAvailable){try{const digest=await crypto.subtle.digest("SHA-256",bytes);chunkHashes.push(Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,"0")).join(""));}catch(error){fingerprintAvailable=false;chunkHashes.length=0;console.warn("Empreinte SHA-256 indisponible pendant l’extraction ZIP.",error);}}
  await saveImportChunk(jobId,role,index++,new Blob([bytes],{type:meta.type}));
 };
 try{
  const sink=new WritableStream({async write(chunk){const bytes=chunk instanceof Uint8Array?chunk:new Uint8Array(chunk);let offset=0;
   if(carry.length){const needed=CHUNK_SIZE-carry.length,take=Math.min(needed,bytes.length),joined=new Uint8Array(carry.length+take);joined.set(carry);joined.set(bytes.subarray(0,take),carry.length);carry=joined;offset=take;if(carry.length===CHUNK_SIZE){await writePart(carry);carry=new Uint8Array(0);}}
   while(offset+CHUNK_SIZE<=bytes.length){await writePart(bytes.subarray(offset,offset+CHUNK_SIZE));offset+=CHUNK_SIZE;}
   if(offset<bytes.length)carry=bytes.slice(offset);
  },async close(){if(carry.length)await writePart(carry);}});
  await entry.getData(sink);
  if(total!==Number(meta.size))throw new Error("Extraction incomplète ou taille incorrecte pour "+meta.name+". Le fichier n’a pas été ajouté à la file.");
  let fingerprint=null;
  if(fingerprintAvailable){try{const manifest="wukong-sha256-chunks-v1|"+total+"|"+chunkHashes.join("|");const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(manifest));fingerprint="sha256-chunked-v1:"+Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,"0")).join("");}catch(error){console.warn("Finalisation de l’empreinte SHA-256 impossible.",error);}}
  const persistedMeta={...meta,chunked:true,jobId,role,fingerprint,fingerprintAlgorithm:fingerprint?"sha256-chunked-v1":null};
  await verifyChunkedFilePersistence(persistedMeta);
  await recordStagedImportMeta(jobId,role,persistedMeta);
  return persistedMeta;
 }catch(error){const partialMeta={...meta,chunked:true,jobId,role};await recordStagedImportMeta(jobId,role,partialMeta,error);throw error;}
}
const $=s=>document.querySelector(s);
const escapeHTML=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600);}
const viewObjectUrls=new Map(),viewObservers=new Map();
function createViewObjectURL(blob){
 const url=URL.createObjectURL(blob),view=currentView||"global";
 if(!viewObjectUrls.has(view))viewObjectUrls.set(view,new Set());
 viewObjectUrls.get(view).add(url);return url;
}
function revokeViewObjectURLs(view){
 const observer=viewObservers.get(view);if(observer){observer.disconnect();viewObservers.delete(view);}
 if(activeCardPreview){activeCardPreview.pause();activeCardPreview=null;}
 const urls=viewObjectUrls.get(view);if(!urls)return;
 for(const url of urls)URL.revokeObjectURL(url);
 viewObjectUrls.delete(view);
}
function go(view){const target=$("#"+view+"View");if(!target){console.warn("Vue Wukong inconnue :",view);toast("Cette rubrique n’est pas disponible.");return false;}if(currentView!==view){if(currentView==="detail")cleanupPdfViewers();revokeViewObjectURLs(currentView);}currentView=view;document.querySelectorAll(".view").forEach(v=>v.classList.remove("active"));target.classList.add("active");document.querySelectorAll(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.view===view));$("#crumb").textContent=({home:"Accueil",library:"Bibliothèque",favorites:"Favoris",add:"Import simple",bulk:"Importation en masse",detail:"Fiche technique",storage:"Stockage",documents:"Documents fédéraux",paths:"Parcours techniques",control:"Contrôle"}[view]||view);window.scrollTo(0,0);if(view==="library")renderLibrary();if(view==="paths")renderLearningPaths();if(view==="favorites")renderFavorites();if(view==="storage")renderStorage();if(view==="documents")renderDocuments();if(view==="control")updateControlModelLabel();if(view==="bulk")renderImportDiagnostics();return true;}
function categorySetup(){const html='<option value="">Choisir les catégories ci-dessous</option>'+CATEGORIES.map(c=>`<option value="${escapeHTML(c[0])}">${escapeHTML(c[0])}</option>`).join("");$("#formCategory").innerHTML=html;$("#categoryFilter").innerHTML='<option value="">Toutes les catégories</option>'+html;$("#categoryGrid").innerHTML=CATEGORIES.map(c=>`<button class="category-card" data-category="${escapeHTML(c[0])}"><span class="category-arrow">↗</span><div class="category-icon">${c[2]}</div><b>${escapeHTML(c[0])}</b><small>${escapeHTML(c[1])}</small></button>`).join("");const host=$("#formCategories");if(host){host.innerHTML=CATEGORIES.map(c=>'<label class="category-choice"><input type="checkbox" name="categories" value="'+escapeHTML(c[0])+'"><span>'+escapeHTML(c[0])+'</span></label>').join("");host.addEventListener("change",()=>{const chosen=host.querySelector('input[name="categories"]:checked');$("#formCategory").value=chosen?.value||"";});}}
async function setupDocumentOptions(){const docs=await allDocs();const select=$("#sourceDocumentSelect");if(select)select.innerHTML='<option value="">Aucun document associé</option>'+docs.map(d=>`<option value="${escapeHTML(d.id)}">${escapeHTML(d.federation)} · ${escapeHTML(d.title)}</option>`).join("");}
function techniqueCategories(t){const values=Array.isArray(t.categories)?t.categories:[];return [...new Set([t.category,...values].filter(x=>CATEGORIES.some(c=>c[0]===x)))];}
function mediaKind(media){
 const type=String(media?.type||media?.blob?.type||"").toLowerCase(),name=String(media?.name||media?.filename||"").toLowerCase(),role=String(media?.role||"").toLowerCase();
 if(type.startsWith("video/")||role.includes("video")||/\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i.test(name))return "video";
 if(type.startsWith("image/")||role.includes("image")||/\.(png|jpe?g|gif|webp|avif|bmp|heic)$/i.test(name))return "image";
 if(type.includes("pdf")||role.includes("pdf")||/\.pdf$/i.test(name))return "pdf";
 return "file";
}
function card(t){
 const cats=techniqueCategories(t),media=t.media||[],video=media.find(m=>mediaKind(m)==='video'&&m.blob),thumb=!video&&media.find(m=>mediaKind(m)==='image'&&m.blob);
 const bg=thumb?'style="background-image:url('+createViewObjectURL(thumb.blob)+')"':'';
 const videoHtml=video?'<video class="tech-thumb-video" muted playsinline loop preload="none" data-card-video src="'+createViewObjectURL(video.blob)+'"></video><span class="video-play-indicator" aria-hidden="true">▶ <small>Voir la vidéo</small></span>':'';
 const icon=CATEGORIES.find(c=>c[0]===cats[0])?.[2]||'武';
 return '<article class="tech-card" data-open="'+t.id+'"><div class="tech-thumb '+(thumb?'photo':video?'video-preview':'')+'" '+bg+'>'+(thumb?'':video?videoHtml:icon)+'<span class="kind">'+(media.length?media.length+' média(s)':'Fiche technique')+'</span></div><div class="tech-info"><h3>'+escapeHTML(t.name||'Titre à compléter')+'</h3><p>'+escapeHTML(cats.join(' · ')||'À déterminer')+' · '+escapeHTML(t.chinese||t.pinyin||'Nom chinois à compléter')+'</p><div class="tech-meta"><span class="difficulty">'+escapeHTML(t.difficulty||'Difficulté à déterminer')+'</span><button class="fav-btn '+(t.favorite?'on':'')+'" data-fav="'+t.id+'" aria-label="Favori">'+(t.favorite?'★':'☆')+'</button></div></div></article>';
}
function activateCardVideoPreviews(container){if(!container||!('IntersectionObserver' in window))return;const observer=new IntersectionObserver(entries=>{for(const entry of entries){const video=entry.target;if(entry.isIntersecting){if(activeCardPreview&&activeCardPreview!==video)activeCardPreview.pause();activeCardPreview=video;if(!video.dataset.loaded){video.dataset.loaded='1';video.load();}const play=video.play();if(play?.catch)play.catch(()=>{if(activeCardPreview===video)activeCardPreview=null;});}else{video.pause();if(activeCardPreview===video)activeCardPreview=null;}}},{rootMargin:'120px',threshold:0.15});viewObservers.set(currentView,observer);container.querySelectorAll('video[data-card-video]').forEach(video=>observer.observe(video));}
async function renderHome(){revokeViewObjectURLs("home");const items=(await allTech()).filter(t=>!t.archivedAt);$("#recentGrid").innerHTML=items.length?items.slice(0,3).map(card).join(""):'<div class="empty"><b>La bibliothèque commence ici.</b>Ajoute ta première technique pour créer le répertoire Wukong.</div>';$("#categoryCount").textContent=`${CATEGORIES.length} catégories`;activateCardVideoPreviews($("#recentGrid"));}
function normalizeSearchText(value){return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[’'\x60]/g," ").replace(/[^a-z0-9]+/g," ").trim();}
function searchValueText(value){
 if(value==null)return "";
 if(Array.isArray(value))return value.map(searchValueText).join(" ");
 if(typeof value==="object")return Object.values(value).map(searchValueText).join(" ");
 return String(value);
}
const SEARCH_SYNONYMS={
 projection:["throw","projeter","lancer"],projections:["throw","projeter"],throw:["projection","projeter"],
 balayage:["sweep","fauchage"],sweep:["balayage","fauchage"],fauchage:["balayage","sweep"],
 cle:["lock","clé"],lock:["cle","clé"],armbar:["clé de bras","cle de bras","bras"],
 poignet:["wrist"],wrist:["poignet"],epaule:["shoulder"],shoulder:["epaule"],coude:["elbow"],elbow:["coude"],
 etranglement:["choke","strangulation"],choke:["etranglement"],saisie:["grab","prise"],grab:["saisie","prise"],
 esquive:["dodge"],dodge:["esquive"],blocage:["block"],block:["blocage"],
 pied:["kick"],kick:["coup de pied","pied"],poing:["punch"],punch:["coup de poing","poing"],
 deplacement:["footwork"],footwork:["deplacement"],taolu:["forme","kata"],kata:["taolu","forme"],
 souplesse:["flexibilite","flexibility"],flexibility:["souplesse"],mobilite:["mobility"],mobility:["mobilite"],
 attaque:["strike"],strike:["attaque"],defense:["defence","defense"],combat:["fighting","fight"],fighting:["combat"]
};
const SEARCH_STOP_WORDS=new Set(["de","du","des","la","le","les","un","une","et","sur","en","a","au","aux","pour","par","the","of","and"]);
function searchEditDistance(a,b,limit=1){
 if(Math.abs(a.length-b.length)>limit)return limit+1;
 let prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  const row=[i];let min=i;
  for(let j=1;j<=b.length;j++){const v=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));row[j]=v;if(v<min)min=v;}
  if(min>limit)return limit+1;prev=row;
 }
 return prev[b.length];
}
function techniqueSearchFields(t){
 const categories=techniqueCategories(t).join(" ");
 const title=normalizeSearchText(t.name);
 const chinese=normalizeSearchText([t.chinese,t.pinyin].join(" "));
 const category=normalizeSearchText([categories,t.category,t.tags].join(" "));
 const technique=normalizeSearchText([t.description,t.steps,t.objectives,t.technicalCues,t.technicalPoints,t.pointsTechniques,t.instructions,t.commonMistakes,t.equipment,t.application,t.deroulement,t.sourceDescriptorText,t.sourceDescription,t.sourceDocumentTitle,t.sourceGrade,t.sourceFederation,t.pdfExtractedText].map(searchValueText).join(" "));
 const media=normalizeSearchText((t.media||[]).map(m=>[m.name,m.filename,m.type,m.role].join(" ")).join(" "));
 return [{text:title,weight:100},{text:chinese,weight:85},{text:category,weight:75},{text:technique,weight:45},{text:media,weight:20}];
}
function searchTermMatch(term,fields){
 const alternatives=[term,...(SEARCH_SYNONYMS[term]||[]).map(normalizeSearchText)].filter(Boolean);
 let best=0;
 for(const field of fields){
  const words=field.text.split(/\s+/).filter(Boolean);
  for(const alt of alternatives){
   if(field.text.includes(alt)){best=Math.max(best,field.weight+(alt===term?20:5));continue;}
   const altWords=alt.split(/\s+/).filter(Boolean);
   if(altWords.length>1&&altWords.every(word=>words.includes(word)))best=Math.max(best,field.weight+3);
   if(altWords.length===1&&alt.length>=5){
    const limit=alt.length>=9?2:1;
    if(words.some(word=>word.length>=5&&searchEditDistance(alt,word,limit)<=limit))best=Math.max(best,field.weight-12);
   }
  }
 }
 return best;
}
function matchesMediaFilter(t,filter){
 if(!filter)return true;
 const media=t.media||[];
 if(filter==="none")return media.length===0;
 if(filter==="video"||filter==="pdf"||filter==="image")return media.some(m=>mediaKind(m)===filter);
 return true;
}
async function renderLibrary(){
 revokeViewObjectURLs("library");
 const items=await allTech(),query=normalizeSearchText($("#searchInput").value),terms=query.split(/\s+/).filter(term=>term&&!SEARCH_STOP_WORDS.has(term)),cat=$("#categoryFilter").value,diff=$("#difficultyFilter").value,mediaFilter=$("#mediaFilter")?.value||"";
 const showArchived=$("#showArchivedToggle")?.checked||false;
 const ranked=items.filter(t=>(showArchived?!!t.archivedAt:!t.archivedAt)&&(!cat||techniqueCategories(t).includes(cat))&&(!diff||t.difficulty===diff)&&matchesMediaFilter(t,mediaFilter)).map(t=>{
  const fields=techniqueSearchFields(t),scores=terms.map(term=>searchTermMatch(term,fields));
  return {t,score:scores.reduce((sum,n)=>sum+n,0),matched:!terms.length||scores.every(n=>n>0)};
 }).filter(x=>x.matched).sort((a,b)=>terms.length?(b.score-a.score||(b.t.createdAt||0)-(a.t.createdAt||0)):(b.t.createdAt||0)-(a.t.createdAt||0));
 const filtered=ranked.map(x=>x.t);
 libraryVisibleIds=filtered.map(t=>String(t.id));
 $("#resultMeta").textContent=filtered.length+" technique(s) · "+librarySelectedIds.size+" sélectionnée(s)"+(terms.length?" · résultats triés par pertinence":"");
 const categoryCounts=CATEGORIES.map(c=>({name:c[0],count:items.filter(t=>!t.archivedAt&&techniqueCategories(t).includes(c[0])).length})).filter(x=>x.count>0).sort((a,b)=>b.count-a.count).slice(0,5);
 const quickTerms=["Clé de poignet","Balayage","Projection","Coup de pied circulaire"];
 $("#searchQuickSuggestions").innerHTML='<div class="quick-suggest-title">Accès rapide</div><div class="quick-suggest-row">'+quickTerms.map(q=>'<button type="button" class="quick-chip" data-search-chip="'+escapeHTML(q)+'">'+escapeHTML(q)+'</button>').join("")+categoryCounts.map(c=>'<button type="button" class="quick-chip category-chip" data-search-category="'+escapeHTML(c.name)+'">'+escapeHTML(c.name)+' <small>'+c.count+'</small></button>').join("")+'</div>';

 const choices=CATEGORIES.map(c=>'<label class="category-choice"><input type="checkbox" data-bulk-category value="'+escapeHTML(c[0])+'"><span>'+escapeHTML(c[0])+'</span></label>').join("");
 const toolbar='<button type="button" class="library-selection-toggle" data-selection-mode-toggle aria-pressed="'+librarySelectionMode+'">'+(librarySelectionMode?"Quitter le mode sélection":"Gérer plusieurs fiches")+(librarySelectedIds.size?" · "+librarySelectedIds.size+" sélectionnée(s)":"")+'</button><details class="library-tools-disclosure" '+(librarySelectionMode?"open":"")+'><summary><span>Outils de bibliothèque</span><small>Classer · contrôler · gérer</small></summary><section class="bulk-library-tools"><p class="library-tools-intro">Ces outils servent à organiser et vérifier tes fiches. La consultation reste séparée de ces opérations.</p><div class="library-tool-actions"><label class="archive-toggle"><input type="checkbox" id="showArchivedToggle"> Afficher les fiches archivées</label><button type="button" class="secondary-btn" data-quality-scan>Contrôler la qualité de toute la bibliothèque</button></div>'+(librarySelectionMode?'<div class="selection-workspace"><div class="bulk-tools-head"><b>Gestion des fiches sélectionnées</b><span>'+librarySelectedIds.size+' sélectionnée(s)</span></div><p class="library-tools-help">1. Coche les fiches dans la liste. 2. Choisis une opération ci-dessous. 3. Confirme pour appliquer les changements.</p><div class="bulk-tools-actions"><button type="button" class="secondary-btn" data-bulk-select-visible>Sélectionner tous les résultats affichés</button><button type="button" class="secondary-btn" data-bulk-clear>Vider la sélection</button></div><div class="bulk-tools-section"><b>1 · Classer par catégories</b><div class="bulk-category-options">'+choices+'</div><div class="bulk-tools-actions"><button type="button" class="secondary-btn" data-bulk-add-categories>Ajouter les catégories choisies</button><button type="button" class="secondary-btn" data-bulk-remove-categories>Retirer les catégories choisies</button></div></div><div class="bulk-tools-section"><b>2 · Améliorer les fiches avec l’IA</b><p class="library-tools-help">Prépare des propositions de correction. Tu peux les relire avant toute modification.</p><div class="bulk-tools-actions"><button type="button" class="secondary-btn" data-quality-enhance>Préparer les corrections IA</button></div><small>Jusqu’à 8 fiches par lancement. Rien n’est modifié avant validation.</small></div><div class="bulk-tools-section"><b>3 · Archiver ou restaurer</b><div class="bulk-tools-actions"><button type="button" class="secondary-btn" data-bulk-archive>Archiver les fiches sélectionnées</button><button type="button" class="secondary-btn" data-bulk-restore>Restaurer les fiches sélectionnées</button></div></div><div class="bulk-tools-section"><b>4 · Modifier la difficulté</b><div class="bulk-difficulty-row"><select id="bulkDifficulty"><option value="">Choisir une difficulté</option><option>À déterminer</option><option>Débutant</option><option>Intermédiaire</option><option>Avancé</option></select><button type="button" class="secondary-btn" data-bulk-apply-difficulty>Appliquer à la sélection</button></div></div><p class="bulk-tools-note">Les opérations s’appliquent uniquement aux fiches sélectionnées. Les vidéos, PDF et autres médias sont conservés.</p></div>':'<p class="library-tools-help">Pour modifier plusieurs fiches en une fois, utilise « Gérer plusieurs fiches ». Le contrôle qualité analyse la bibliothèque sans modifier automatiquement tes fiches.</p>')+'</section></details>';
 $("#bulkLibraryTools").innerHTML=toolbar;
 $("#libraryView").classList.toggle("selection-mode",librarySelectionMode);if($("#showArchivedToggle"))$("#showArchivedToggle").checked=showArchived;
 $("#libraryGrid").innerHTML=filtered.length?filtered.map(t=>{const html=card(t);return librarySelectionMode?html.replace('<article class="tech-card" data-open="'+t.id+'">','<article class="tech-card" data-open="'+t.id+'"><label class="bulk-card-select" title="Sélectionner cette fiche"><input type="checkbox" data-bulk-select="'+escapeHTML(String(t.id))+'" '+(librarySelectedIds.has(String(t.id))?'checked':'')+'><span>Sélectionner</span></label>'):html;}).join(""):'<div class="empty"><b>Aucun résultat.</b>Essaie un autre terme, un filtre moins strict ou ajoute une fiche.</div>';
 activateCardVideoPreviews($("#libraryGrid"));
}
async function applyBulkLibraryAction(action){
 const ids=[...librarySelectedIds];if(!ids.length){toast("Sélectionne d’abord des exercices.");return;}
 const selectedCategories=[...document.querySelectorAll("[data-bulk-category]:checked")].map(x=>x.value);
 if((action==="add"||action==="remove")&&!selectedCategories.length){toast("Choisis au moins une catégorie.");return;}
 const difficulty=$("#bulkDifficulty")?.value||"";
 if(action==="difficulty"&&!difficulty){toast("Choisis une difficulté.");return;}
 const label=action==="add"?"ajouter les catégories":action==="remove"?"retirer les catégories":action==="difficulty"?"modifier la difficulté":action==="archive"?"archiver les fiches":"restaurer les fiches";
 if(!confirm("Appliquer cette action à "+ids.length+" fiche(s) : "+label+" ?"))return;
 const all=await allTech();let updated=0;
 for(const t of all){
  if(!ids.includes(String(t.id)))continue;
  const current=techniqueCategories(t);
  if(action==="add"){t.categories=[...new Set([...current,...selectedCategories])];}
  else if(action==="remove"){t.categories=current.filter(c=>!selectedCategories.includes(c));}
  else if(action==="difficulty"){t.difficulty=difficulty;}else if(action==="archive"){t.archivedAt=Date.now();}else if(action==="restore"){delete t.archivedAt;}
  if(action==="add"||action==="remove"){t.category=t.categories[0]||"";}
  t.updatedAt=Date.now();await saveTech(t);updated++;
 }
 librarySelectedIds.clear();toast(updated+" fiche(s) modifiée(s).");await renderLibrary();await renderHome();
}
async function prepareQualityEnhancements(explicitIds=null){
 const ids=Array.isArray(explicitIds)?explicitIds.map(String):[...librarySelectedIds];
 if(!ids.length){toast("Sélectionne d’abord les fiches à améliorer.");return;}
 const key=localStorage.getItem("wukong-gemini-api-key")||"";
 if(!key){toast("Ajoute ta clé Gemini dans les paramètres avant l’analyse.");openSettings();return;}
 const all=await allTech(),targets=ids.map(id=>all.find(t=>String(t.id)===id)).filter(t=>t&&!t.archivedAt).slice(0,8);
 if(!targets.length){toast("Aucune fiche active dans la sélection.");return;}
 const panel=$("#libraryQualityResults");panel.hidden=false;
 panel.innerHTML='<div class="quality-scan-summary"><b>Préparation des propositions IA</b><span data-quality-progress>0 / '+targets.length+' fiche(s) analysée(s). Les fiches originales restent intactes.</span></div><div data-quality-suggestions></div>';
 const host=panel.querySelector("[data-quality-suggestions]");let completed=0,failed=0;
 for(const t of targets){
  const progress=panel.querySelector("[data-quality-progress]");if(progress)progress.textContent="Analyse de "+(completed+failed+1)+" / "+targets.length+" · "+(t.name||"Fiche sans titre");
  const source={name:t.name||"",description:t.description||"",steps:t.steps||"",objectives:t.objectives||"",technicalCues:t.technicalCues||"",commonMistakes:t.commonMistakes||"",equipment:t.equipment||"",difficulty:t.difficulty||"",tags:Array.isArray(t.tags)?t.tags:[],chinese:t.chinese||"",pinyin:t.pinyin||"",category:techniqueCategories(t).join(", "),sourceDescriptor:t.sourceDescriptorText||"",sourceDocument:t.sourceDocumentTitle||"",pdfText:t.pdfExtractedText||""};
  const evidence=techniqueEvidenceText(t);
  const prompt="Tu es rédacteur technique francophone spécialisé en kung-fu et arts martiaux chinois. Tu dois améliorer une fiche existante sans inventer d'information. Utilise uniquement les éléments explicitement présents dans les données et le texte source. Ne déduis pas un niveau, un équipement, une cible, une saisie ou une étape qui n'est pas attesté. Corrige le français, clarifie les formulations et structure les étapes. Pour un champ sans preuve suffisante, retourne une chaîne vide. Le titre doit être court, précis et en français. difficulty doit être exactement l'une des valeurs : À déterminer, Débutant, Intermédiaire, Avancé ; conserve À déterminer si le contenu ne permet pas de trancher. tags doit être un tableau de mots-clés réellement présents. Réponds uniquement en JSON avec les clés name, description, steps, objectives, technicalCues, commonMistakes, equipment, difficulty, tags et reason. reason explique brièvement les limites éventuelles.\n\nDONNÉES ACTUELLES :\n"+JSON.stringify(source)+"\n\nCONTENU TECHNIQUE DISPONIBLE :\n"+(evidence||"Aucun texte complémentaire.")+"\n\nNe complète pas les champs vides en imaginant une technique. Propose uniquement une amélioration justifiée.";
  try{
   const response=await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/models/"+getGeminiModel()+":generateContent?key="+encodeURIComponent(key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseMimeType:"application/json",temperature:0.15}})});
   const body=await response.json();if(!response.ok)throw Error(body.error?.message||"Gemini HTTP "+response.status);
   const result=parseAIJson(aiText(body))||{};
   const fields=["name","description","steps","objectives","technicalCues","commonMistakes","equipment","difficulty","tags"];
   const proposal={};for(const field of fields){const value=result[field];if(field==="tags"){proposal[field]=Array.isArray(value)?[...new Set(value.map(x=>String(x||"").trim()).filter(Boolean))]:[];}else proposal[field]=String(value??"").trim();}
   proposal.reason=String(result.reason||"");
   const hasChanges=fields.some(field=>field==="tags"?JSON.stringify(proposal[field])!==JSON.stringify(t.tags||[]):proposal[field]&&proposal[field]!==String(t[field]??""));
   if(!hasChanges){failed++;host.insertAdjacentHTML("beforeend",'<p class="quality-scan-row"><b>'+escapeHTML(t.name||"Fiche sans titre")+'</b><small>Aucune amélioration suffisamment justifiée. Fiche laissée intacte.</small></p>');}
   else{qualitySuggestions.set(String(t.id),{proposal,source:Object.fromEntries(["name","description","steps","objectives","technicalCues","commonMistakes","equipment","difficulty","tags"].map(k=>[k,k==="tags"?JSON.stringify(t.tags||[]):String(t[k]??"")]))});host.insertAdjacentHTML("beforeend",renderQualitySuggestionCard(t,proposal));completed++;}
  }catch(error){failed++;host.insertAdjacentHTML("beforeend",'<p class="quality-scan-row"><b>'+escapeHTML(t.name||"Fiche sans titre")+'</b><small>Analyse non terminée : '+escapeHTML(error.message||"erreur Gemini")+'. La fiche est intacte.</small></p>');}
  if(progress)progress.textContent=String(completed+failed)+" / "+targets.length+" fiche(s) traitée(s) · "+completed+" proposition(s), "+failed+" sans proposition.";
 }
 toast("Analyse terminée : "+completed+" proposition(s) à vérifier.");
}
function renderQualitySuggestionCard(t,proposal){
 const fields=[["name","Titre"],["description","Description"],["steps","Étapes"],["objectives","Objectifs"],["technicalCues","Points techniques"],["commonMistakes","Erreurs fréquentes"],["equipment","Matériel"],["difficulty","Difficulté"],["tags","Mots-clés"]];
 const rows=fields.filter(([key])=>key==="tags"?JSON.stringify(proposal[key])!==JSON.stringify(t.tags||[]):proposal[key]&&proposal[key]!==String(t[key]??"")).map(([key,label])=>'<label class="quality-field-choice"><input type="checkbox" data-quality-field="'+key+'" data-quality-id="'+escapeHTML(String(t.id))+'" checked><span><b>'+label+'</b><small>Actuel : '+escapeHTML(key==="tags"?(t.tags||[]).join(", "):String(t[key]||"Non renseigné"))+'</small><small class="quality-proposed">Proposition : '+escapeHTML(key==="tags"?proposal[key].join(", "):proposal[key])+'</small></span></label>').join("");
 return '<article class="quality-suggestion-card" data-quality-card="'+escapeHTML(String(t.id))+'"><div class="quality-suggestion-head"><b>'+escapeHTML(t.name||"Fiche sans titre")+'</b><button type="button" class="primary-btn" data-quality-apply="'+escapeHTML(String(t.id))+'">Valider les champs cochés</button></div>'+rows+(proposal.reason?'<small class="quality-reason">'+escapeHTML(proposal.reason)+'</small>':"")+'</article>';
}
async function applyQualitySuggestion(id){
 const entry=qualitySuggestions.get(String(id));if(!entry)return;
 const checked=[...document.querySelectorAll('[data-quality-id="'+CSS.escape(String(id))+'"]:checked')];
 if(!checked.length){toast("Coche au moins un champ à appliquer.");return;}
 const all=await allTech(),t=all.find(x=>String(x.id)===String(id));if(!t){toast("Cette fiche n’existe plus.");return;}
 const proposal=entry.proposal,allowed=["name","description","steps","objectives","technicalCues","commonMistakes","equipment","difficulty","tags"];
 const safe=checked.filter(input=>{const key=input.dataset.qualityField;if(!allowed.includes(key))return false;const current=key==="tags"?JSON.stringify(t.tags||[]):String(t[key]??"");return current===entry.source[key];});
 const conflicts=checked.length-safe.length;
 if(!safe.length){toast("La fiche a changé depuis l’analyse. Relance une proposition avant de valider.");return;}
 const labels=safe.map(input=>input.closest("label")?.querySelector("b")?.textContent||input.dataset.qualityField);
 if(!confirm("Appliquer "+safe.length+" champ(s) à cette fiche ?\n\n"+labels.join(", ")+(conflicts?"\n\n"+conflicts+" champ(s) modifié(s) depuis l’analyse seront ignorés.":"")+"\n\nLes vidéos, PDF et autres médias ne seront pas modifiés."))return;
 let applied=0;
 for(const input of safe){const key=input.dataset.qualityField,value=proposal[key];if(key==="tags"){if(Array.isArray(value)){t.tags=value;applied++;}}else if(typeof value==="string"&&value.trim()){t[key]=value.trim();applied++;}}
 if(!applied){toast("Aucun champ exploitable à appliquer.");return;}
 t.updatedAt=Date.now();
 if(safe.some(input=>["name","description","steps","objectives","technicalCues","commonMistakes","equipment","tags"].includes(input.dataset.qualityField))){t.titleReviewVersion=0;t.titleReviewFingerprint="";t.titleReviewIgnoredFingerprint="";}
 if(safe.some(input=>["description","steps","objectives","technicalCues","commonMistakes","equipment","tags","name"].includes(input.dataset.qualityField))){delete t.categoryReviewFingerprint;delete t.categoryReviewVersion;}
 await saveTech(t);qualitySuggestions.delete(String(id));
 const card=$("#libraryQualityResults").querySelector('[data-quality-card="'+CSS.escape(String(id))+'"]');if(card)card.remove();
 toast(applied+" champ(s) mis à jour. "+conflicts+" champ(s) ignoré(s) car modifiés depuis l’analyse. Médias conservés.");
 if(currentView==="library")await renderLibrary();else await renderHome();
}
async function runLibraryQualityScan(){
 const allItems=await allTech(),items=allItems.filter(t=>!t.archivedAt),groups=new Map(),incomplete=[],mediaIssues=[],similarPairs=[],mediaDuplicateGroups=new Map(),associationIssues=[],classificationIssues=[];
 const norm=s=>normalizeSearchText(s).replace(/\s+/g," ").trim();
 const mediaHashCache=new Map(),panel=$("#libraryQualityResults");
 panel.hidden=false;panel.innerHTML='<div class="quality-scan-summary"><b>Contrôle de la bibliothèque en cours</b><span>Analyse des fiches et des médias locaux…</span></div>';
 for(const t of items){
  const key=norm(t.name);if(key){if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);}
  const missing=[];
  const fieldQuality=(value,label,minLength)=>{const valueText=String(value??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();if(!valueText)return label+" absent";const normalized=normalizeSearchText(valueText);if(/^(a completer|non renseigne|non renseignee|aucun|aucune|n a pas ete renseigne|a definir|texte a venir|description|etapes|points techniques|objectif)$/.test(normalized))return label+" à renseigner";if(valueText.length<minLength)return label+" très court ("+valueText.length+" caractères)";return "";};
  const titleIssue=fieldQuality(t.name,"titre",4);if(titleIssue||/^(exercice|technique|video|vidéo|à compléter|a completer)$/i.test(String(t.name||"").trim()))missing.push(titleIssue||"titre générique à préciser");
  if(!techniqueCategories(t).length)missing.push("catégorie absente");
  for(const [field,label,minLength] of [["description","description",35],["steps","étapes",25],["objectives","objectif",15],["technicalCues","points techniques",25]]){const issue=fieldQuality(t[field],label,minLength);if(issue)missing.push(issue);}
  const rawCategories=[...(Array.isArray(t.categories)?t.categories:[]),...(t.category?[t.category]:[])].map(x=>String(x||"").trim()).filter(Boolean);const invalidCategories=[...new Set(rawCategories.filter(x=>!CATEGORIES.some(c=>c[0]===x)))];const duplicateCategories=rawCategories.filter((x,i)=>rawCategories.indexOf(x)!==i);if(invalidCategories.length||duplicateCategories.length)classificationIssues.push({t,invalidCategories,duplicateCategories:[...new Set(duplicateCategories)]});
  if(missing.length)incomplete.push({t,missing});
  const media=t.media||[],problems=[],checkedMedia=[];
  for(const m of media){
   let duplicate=false;
   for(const previous of checkedMedia){
    const sameSize=Number(previous?.blob?.size||previous?.size||0)===Number(m?.blob?.size||m?.size||0);
    if(sameSize&&previous?.blob instanceof Blob&&m?.blob instanceof Blob&&await blobsHaveSameContent(previous.blob,m.blob)){duplicate=true;break;}
    if(!(previous?.blob instanceof Blob)||!(m?.blob instanceof Blob)){if(mediaIdentity(previous)===mediaIdentity(m)){duplicate=true;break;}}
   }
   if(duplicate)problems.push("média présent plusieurs fois : "+(m.name||"sans nom"));
   checkedMedia.push(m);
   if(!m.blob||typeof m.blob.size!=="number")problems.push("fichier média absent ou illisible : "+(m.name||"sans nom"));
   else if(m.blob.size===0)problems.push("fichier vide (0 octet) : "+(m.name||"sans nom"));
   else if(typeof m.blob.slice==="function"&&typeof m.blob.slice(0,1).arrayBuffer==="function"){
    try{await m.blob.slice(0,1).arrayBuffer();}catch{problems.push("fichier impossible à lire : "+(m.name||"sans nom"));}
   }
   if(!m.name)problems.push("média sans nom de fichier");
   const filename=String(m.name||"").toLowerCase(),mime=String(m.type||m.blob?.type||"").toLowerCase();
   if(/\.pdf$/i.test(filename)&&mime&&!mime.includes("pdf"))problems.push("extension PDF mais type déclaré différent : "+m.name);
   if(/\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(filename)&&mime&&!mime.startsWith("video/"))problems.push("extension vidéo mais type déclaré différent : "+m.name);
  }
  if(problems.length)mediaIssues.push({t,problems:[...new Set(problems)]});
  const pdfs=media.filter(m=>String(m.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(String(m.name||"")));
  const videos=media.filter(m=>String(m.type||"").toLowerCase().startsWith("video/")||String(m.role||"").toLowerCase().includes("video")||/\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(String(m.name||"")));
  if(videos.length&&!pdfs.length)associationIssues.push({t,kind:"video-without-pdf",detail:"Vidéo présente sans PDF associé dans cette fiche. À vérifier : le PDF peut être conservé ailleurs ou ne pas exister."});
  if(pdfs.length&&!videos.length)associationIssues.push({t,kind:"pdf-without-video",detail:"PDF présent sans vidéo associée dans cette fiche. À vérifier : le document peut être autonome ou la vidéo peut manquer."});
 }
 // Audit transversal des doublons : empreinte PDF, nom + taille pour les vidéos (indicatif).
 let mediaChecked=0;
 for(const t of allItems){for(const m of t.media||[]){
  const type=String(m.type||"").toLowerCase(),name=String(m.name||"");
  const isPdf=type.includes("pdf")||/\.pdf$/i.test(name);
  const isVideo=type.startsWith("video/")||String(m.role||"").toLowerCase().includes("video")||/\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(name);
  if(!isPdf&&!isVideo||!m.blob||typeof m.blob.size!=="number"||m.blob.size===0)continue;
  let key="",method="";
  if(isPdf){let hash=mediaHashCache.get(m.blob);if(!hash){hash=pdfContentHash(m.blob);mediaHashCache.set(m.blob,hash);}try{hash=await hash;}catch{hash="";}
   if(hash){key="pdf:sha256:"+hash;method="PDF identique (SHA-256)";}else{key="pdf:name-size:"+norm(name)+":"+Number(m.blob.size);method="PDF potentiellement identique (nom + taille)";}}
  else{const normalizedName=norm(name);if(!normalizedName)continue;key="video:name-size:"+normalizedName+":"+Number(m.blob.size);method="Vidéo potentiellement identique (nom + taille)";}
  if(!mediaDuplicateGroups.has(key))mediaDuplicateGroups.set(key,{method,entries:[]});mediaDuplicateGroups.get(key).entries.push({t,m});mediaChecked++;
 }if(mediaChecked&&mediaChecked%20===0)panel.innerHTML='<div class="quality-scan-summary"><b>Contrôle de la bibliothèque en cours</b><span>'+mediaChecked+' médias vidéo/PDF examinés… Aucun fichier n’est modifié.</span></div>';}
 const mediaDuplicates=[...mediaDuplicateGroups.values()].map(g=>({...g,entries:g.entries.filter((entry,index,array)=>array.findIndex(other=>String(other.t.id)===String(entry.t.id))===index)})).filter(g=>g.entries.length>1);
 const duplicates=[...groups.entries()].filter(([key,list])=>key&&list.length>1).map(([key,list])=>list),duplicateIds=new Set(duplicates.flatMap(g=>g.map(t=>String(t.id))));
 for(let i=0;i<items.length;i++){const first=items[i];if(!first.name)continue;for(let j=i+1;j<items.length;j++){const second=items[j];if(!second.name||norm(first.name)===norm(second.name))continue;const a=techniqueCategories(first),b=techniqueCategories(second);if(a.length&&b.length&&!a.some(c=>b.includes(c)))continue;const match=findSimilarTechnique([first],second);if(match&&match.score>=.76&&!duplicateIds.has(String(first.id))&&!duplicateIds.has(String(second.id)))similarPairs.push({a:first,b:second,reason:match.reason,score:match.score});}}
 const mediaDuplicateHtml=mediaDuplicates.length?'<h4 id="quality-media-duplicates">Doublons de médias entre fiches</h4><p class="quality-scan-note">Les PDF sont comparés par contenu lorsque SHA-256 est disponible. Les vidéos sont repérées par nom et taille : ce sont des correspondances possibles, pas une preuve de contenu identique. Les fiches archivées sont incluses. Aucun média n’a été supprimé ni déplacé.</p>'+mediaDuplicates.map(group=>'<div class="quality-scan-row"><b>'+escapeHTML(group.method)+'</b><small>'+group.entries.map(({t,m})=>escapeHTML((t.name||"Fiche sans titre")+(t.archivedAt?" · archivée":"")+" — "+(m.name||"média sans nom"))).join("<br>")+'</small>'+group.entries.map(({t})=>'<button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(t.id))+'">Ouvrir « '+escapeHTML(t.name||"Sans titre")+' »</button>').join("")+'</div>').join(""):'<h4 id="quality-media-duplicates">Doublons de médias entre fiches</h4><p>Aucun groupe de médias vidéo/PDF potentiellement répété détecté.</p>';
 const associationHtml=associationIssues.length?'<h4 id="quality-associations">Associations vidéo / PDF à vérifier</h4><p class="quality-scan-note">Ce contrôle signale uniquement une composition inhabituelle. Une fiche vidéo sans PDF ou un PDF sans vidéo peut être parfaitement volontaire.</p>'+associationIssues.map(({t,detail,kind})=>'<div class="quality-scan-row"><b>'+escapeHTML(t.name||"Fiche sans titre")+'</b><small>'+escapeHTML(detail)+'</small><button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(t.id))+'">Ouvrir la fiche et vérifier</button><button type="button" class="text-btn" data-association-review="'+escapeHTML(String(t.id))+'" data-association-kind="'+(kind==="video-without-pdf"?"pdf":"video")+'">Chercher un média complémentaire</button></div>').join(""):'<h4 id="quality-associations">Associations vidéo / PDF à vérifier</h4><p>Aucune association inhabituelle détectée.</p>';;
 const classificationHtml=classificationIssues.length?'<h4 id="quality-classification">Classements à vérifier</h4><p class="quality-scan-note">Catégories inconnues ou répétées détectées dans certaines fiches. Rien n’est modifié automatiquement.</p>'+classificationIssues.map(({t,invalidCategories,duplicateCategories})=>'<div class="quality-scan-row"><b>'+escapeHTML(t.name||"Fiche sans titre")+'</b><small>'+(invalidCategories.length?'Catégories non reconnues : '+escapeHTML(invalidCategories.join(" · ")):'')+(duplicateCategories.length?' · Catégories répétées : '+escapeHTML(duplicateCategories.join(" · ")):'')+'</small><button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(t.id))+'">Vérifier le classement</button><button type="button" class="text-btn" data-quality-enhance="'+escapeHTML(String(t.id))+'">Proposer une correction IA</button></div>').join(""):'<h4 id="quality-classification">Classements à vérifier</h4><p>Aucune catégorie inconnue ou répétée détectée.</p>'
 const affectedIds=new Set([...incomplete.map(x=>String(x.t.id)),...mediaIssues.map(x=>String(x.t.id)),...associationIssues.map(x=>String(x.t.id)),...classificationIssues.map(x=>String(x.t.id)),...duplicates.flat().map(x=>String(x.id)),...similarPairs.flatMap(x=>[String(x.a.id),String(x.b.id)]),...mediaDuplicates.flatMap(g=>g.entries.map(x=>String(x.t.id)))]);
 const dashboard=[["Doublons de titres",duplicates.length,"quality-title-duplicates"],["Fiches similaires",similarPairs.length,"quality-similar"],["À compléter",incomplete.length,"quality-incomplete"],["Anomalies médias",mediaIssues.length,"quality-media-integrity"],["Associations",associationIssues.length,"quality-associations"],["Médias répétés",mediaDuplicates.length,"quality-media-duplicates"],["Classements",classificationIssues.length,"quality-classification"]];
 const dashboardHtml='<div class="quality-dashboard" aria-label="Accès rapide aux résultats">'+dashboard.map(([label,count,target])=>'<button type="button" data-quality-jump="'+target+'" '+(!count?'disabled':'')+'><b>'+count+'</b><span>'+label+'</span></button>').join("")+'</div><p class="quality-dashboard-total">'+affectedIds.size+' fiche(s) distincte(s) concernée(s). Sélectionne un indicateur pour accéder directement aux détails.</p>';
 panel.innerHTML=dashboardHtml+'<div class="quality-scan-summary"><b>Résultat du contrôle qualité</b><span>'+duplicates.length+' groupe(s) de titres identiques · '+similarPairs.length+' paire(s) de contenu proche · '+incomplete.length+' fiche(s) à compléter · '+mediaIssues.length+' fiche(s) avec anomalie média · '+associationIssues.length+' association(s) à vérifier · '+mediaDuplicates.length+' groupe(s) de médias répétés · '+classificationIssues.length+' classement(s) à vérifier</span></div>'+
 mediaDuplicateHtml+classificationHtml+associationHtml+
 (duplicates.length?'<h4 id="quality-title-duplicates">Doublons de titre exacts</h4>'+duplicates.map(group=>'<div class="quality-scan-row"><b>'+escapeHTML(group[0].name||"Sans titre")+'</b><small>'+group.length+' fiches : '+group.map(t=>escapeHTML(t.name||t.id)).join(" · ")+'</small>'+group.map(t=>'<button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(t.id))+'">Ouvrir cette fiche</button>').join("")+'</div>').join(""):'<p>Aucun doublon de titre exact détecté.</p>')+
 (similarPairs.length?'<h4 id="quality-similar">Exercices potentiellement similaires à comparer</h4>'+similarPairs.slice(0,100).map(({a,b,reason,score})=>'<div class="quality-scan-row"><b>'+escapeHTML(a.name||"Sans titre")+' ↔ '+escapeHTML(b.name||"Sans titre")+'</b><small>'+escapeHTML(reason)+' · proximité indicative '+Math.round(score*100)+' % · comparaison automatique à confirmer</small><button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(a.id))+'">Ouvrir la première fiche</button><button type="button" class="text-btn" data-merge-review="'+escapeHTML(String(a.id))+'" data-merge-source="'+escapeHTML(String(b.id))+'">Comparer et compléter A depuis B</button><button type="button" class="text-btn" data-merge-review="'+escapeHTML(String(b.id))+'" data-merge-source="'+escapeHTML(String(a.id))+'">Comparer et compléter B depuis A</button></div>').join("")+(similarPairs.length>100?'<p>100 premières paires affichées sur '+similarPairs.length+'.</p>':""):'<p>Aucune paire de contenu proche détectée dans les catégories comparables.</p>')+
 (incomplete.length?'<h4 id="quality-incomplete">Fiches à compléter</h4>'+incomplete.map(({t,missing})=>'<div class="quality-scan-row"><b>'+escapeHTML(t.name||"Sans titre")+'</b><small>Champs à vérifier : '+escapeHTML(missing.join(", "))+'</small><button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(t.id))+'">Ouvrir et compléter la fiche</button><button type="button" class="text-btn" data-quality-enhance="'+escapeHTML(String(t.id))+'">Proposer une correction IA</button></div>').join(""):'<p>Aucune fiche incomplète selon les critères automatiques.</p>')+
 (mediaIssues.length?'<h4 id="quality-media-integrity">Intégrité des médias à vérifier</h4>'+mediaIssues.map(({t,problems})=>'<div class="quality-scan-row"><b>'+escapeHTML(t.name||"Sans titre")+'</b><small>'+escapeHTML(problems.join(" · "))+'</small><button type="button" class="text-btn" data-quality-edit="'+escapeHTML(String(t.id))+'">Ouvrir et examiner les médias</button></div>').join(""):'<p>Aucune anomalie de fichier média détectée dans les fiches contrôlées.</p>');
 panel.hidden=false;toast("Contrôle terminé : "+mediaIssues.length+" anomalie(s) média, "+associationIssues.length+" association(s) à vérifier, "+incomplete.length+" fiche(s) à compléter.");
}

async function openAssociationReview(targetId,missingKind){
 const all=await allTech(),target=all.find(t=>String(t.id)===String(targetId));if(!target){toast("Fiche cible introuvable.");return;}
 const wanted=missingKind==="pdf"?"pdf":"video",isWanted=m=>wanted==="pdf"?(String(m.type||m.blob?.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(String(m.name||""))):(String(m.type||m.blob?.type||"").toLowerCase().startsWith("video/")||String(m.role||"").toLowerCase().includes("video")||/\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(String(m.name||"")));
 const words=new Set(normalizeSearchText(target.name).split(/\s+/).filter(w=>w.length>2)),candidates=[];
 for(const source of all){if(String(source.id)===String(target.id))continue;for(let index=0;index<(source.media||[]).length;index++){const media=source.media[index];if(!isWanted(media)||!media.blob?.size||!(await findNewMediaByContent(target,[media])).length)continue;const tokens=normalizeSearchText((media.name||"")+" "+(source.name||"")).split(/\s+/).filter(w=>w.length>2),overlap=[...new Set(tokens)].filter(w=>words.has(w)).length,sameCategory=techniqueCategories(source).some(c=>techniqueCategories(target).includes(c));candidates.push({source,media,index,score:overlap+(sameCategory?1:0),sameCategory});}}
 candidates.sort((a,b)=>b.score-a.score);window.__wukongAssociationCandidates=candidates.slice(0,60);
 const label=wanted==="pdf"?"PDF":"vidéo",host=$("#libraryQualityResults");
 host.innerHTML='<div class="merge-review"><div class="merge-review-head"><b>Recherche d’un '+label+' à associer</b><button type="button" class="text-btn" data-association-close>Retour au contrôle qualité</button></div><h4>Fiche cible : '+escapeHTML(target.name||"Sans titre")+'</h4><p class="merge-review-note">Choisis manuellement le bon fichier. Le classement par nom et catégorie est indicatif. Aucun fichier ne sera déplacé ou supprimé.</p>'+(candidates.length?'<h4>'+candidates.length+' candidat(s) affiché(s)</h4>'+window.__wukongAssociationCandidates.map((c,i)=>'<label class="merge-choice"><input type="checkbox" data-association-media="'+i+'"><span><b>'+escapeHTML(c.media.name||"Fichier sans nom")+'</b><small>Fiche source : '+escapeHTML(c.source.name||"Sans titre")+' · '+(c.media.blob.size/1048576).toFixed(1)+' Mo · '+(c.sameCategory?"catégorie commune":"catégorie différente")+'</small></span></label>').join("")+'<button type="button" class="primary-btn" data-association-apply="'+escapeHTML(String(target.id))+'">Copier les médias sélectionnés</button>':'<p>Aucun média complémentaire trouvé dans les autres fiches.</p>')+'</div>';
}
async function applyAssociationMedia(targetId){
 const target=(await allTech()).find(t=>String(t.id)===String(targetId));if(!target){toast("Fiche cible introuvable.");return;}
 const candidates=window.__wukongAssociationCandidates||[],chosen=[...$("#libraryQualityResults").querySelectorAll("[data-association-media]:checked")].map(x=>candidates[Number(x.dataset.associationMedia)]).filter(Boolean);
 if(!chosen.length){toast("Sélectionne au moins un média.");return;}
 if(!confirm("Copier "+chosen.length+" média(s) vers « "+target.name+" » ? Les originaux resteront dans les fiches sources."))return;
 let added=0;for(const item of chosen)added+=await appendNewMediaByContent(target,[item.media]);if(added){target.updatedAt=Date.now();await saveTech(target);}toast(added+" média(s) copié(s). Les originaux sont conservés.");await runLibraryQualityScan();
}

const MERGEABLE_FIELDS=[
 ["description","Description"],["steps","Étapes techniques"],["objectives","Objectifs"],
 ["technicalCues","Points techniques"],["commonMistakes","Erreurs fréquentes"],["equipment","Matériel"],
 ["chinese","Nom chinois"],["pinyin","Pinyin"],["sourceUrl","Lien source"],
 ["sourceFederation","Fédération"],["sourceGrade","Grade"],["sourceDocument","Document source"],["tags","Mots-clés"]
];
async function openMergeReview(targetId,sourceId){
 const all=await allTech(),target=all.find(t=>String(t.id)===String(targetId)),source=all.find(t=>String(t.id)===String(sourceId));
 if(!target||!source){toast("Une des fiches n'existe plus.");return;}
 const fields=MERGEABLE_FIELDS.filter(([key])=>String(source[key]||"").trim()&&!String(target[key]||"").trim());
 const categories=techniqueCategories(source).filter(c=>!techniqueCategories(target).includes(c));
 const media=[];for(let index=0;index<(source.media||[]).length;index++){const m=source.media[index];if((await findNewMediaByContent(target,[m])).length)media.push({m,index});}
 const host=$("#libraryQualityResults");
 host.innerHTML='<div class="merge-review"><div class="merge-review-head"><b>Comparaison avant rapprochement</b><button type="button" class="text-btn" data-merge-close>Retour au contrôle qualité</button></div><div class="merge-review-columns"><section><h4>Fiche conservée et complétée</h4><b>'+escapeHTML(target.name||"Sans titre")+'</b><p>'+escapeHTML(target.description||"Aucune description")+'</p><small>'+escapeHTML(techniqueCategories(target).join(" · ")||"Sans catégorie")+' · '+(target.media||[]).length+' média(s)</small></section><section><h4>Informations proposées</h4><b>'+escapeHTML(source.name||"Sans titre")+'</b><p>'+escapeHTML(source.description||"Aucune description")+'</p><small>'+escapeHTML(techniqueCategories(source).join(" · ")||"Sans catégorie")+' · '+(source.media||[]).length+' média(s)</small></section></div><p class="merge-review-note">Seules les informations manquantes de la première fiche pourront être complétées. La seconde fiche restera intacte. Aucun titre ni contenu existant ne sera remplacé.</p>'+
 (fields.length?'<h4>Informations à transférer</h4>'+fields.map(([key,label])=>'<label class="merge-choice"><input type="checkbox" data-merge-field="'+key+'" checked><span><b>'+label+'</b><small>'+escapeHTML(String(source[key]).slice(0,320))+'</small></span></label>').join(""):'<p>Aucun champ textuel manquant à compléter.</p>')+
 (categories.length?'<h4>Catégories supplémentaires</h4>'+categories.map(c=>'<label class="merge-choice"><input type="checkbox" data-merge-category="'+escapeHTML(c)+'" checked><span>'+escapeHTML(c)+'</span></label>').join(""):'')+
 (media.length?'<h4>Médias à associer</h4><p class="merge-review-note">Par défaut, le média est copié dans la fiche de référence et reste aussi dans la fiche source. Tu peux demander son retrait de la fiche source, mais cette opération exige une confirmation supplémentaire.</p>'+media.map(({m,index})=>'<div class="merge-choice"><label><input type="checkbox" data-merge-media="'+index+'" checked><span><b>'+escapeHTML(m.name||"Média sans nom")+'</b><small>'+escapeHTML(m.type||"Type inconnu")+' · '+Math.round((m.blob?.size||0)/1024)+' Ko</small></span></label><label class="merge-remove-choice"><input type="checkbox" data-merge-remove-media="'+index+'"><span>Retirer de la fiche source après copie</span></label></div>').join(""):'<p>Aucun nouveau média à associer.</p>')+
 '<div class="merge-review-actions"><button type="button" class="primary-btn" data-merge-apply data-merge-target="'+escapeHTML(String(target.id))+'" data-merge-source="'+escapeHTML(String(source.id))+'">Valider les éléments cochés</button><button type="button" class="secondary-btn" data-merge-close>Annuler</button></div></div>';
 host.hidden=false;host.scrollIntoView({behavior:"smooth",block:"start"});
}
async function applyReviewedMerge(targetId,sourceId){
 const all=await allTech(),target=all.find(t=>String(t.id)===String(targetId)),source=all.find(t=>String(t.id)===String(sourceId));
 if(!target||!source){toast("Impossible de retrouver les deux fiches.");return;}
 const host=$("#libraryQualityResults"),chosen=[...host.querySelectorAll("[data-merge-field]:checked")].map(x=>x.dataset.mergeField);
 const chosenCats=[...host.querySelectorAll("[data-merge-category]:checked")].map(x=>x.dataset.mergeCategory);
 const selectedMediaIndices=[...host.querySelectorAll("[data-merge-media]:checked")].map(x=>Number(x.dataset.mergeMedia));
 const media=selectedMediaIndices.map(i=>source.media?.[i]).filter(Boolean);
 const removeIndices=[...host.querySelectorAll("[data-merge-remove-media]:checked")].map(x=>Number(x.dataset.mergeRemoveMedia)).filter(i=>selectedMediaIndices.includes(i)&&source.media?.[i]);
 if(removeIndices.length&&!confirm("Confirmer le retrait de "+removeIndices.length+" média(s) de la fiche source après leur copie dans la fiche de référence ?\n\nLa fiche source sera conservée, mais les fichiers cochés seront retirés de ses médias. Cette action ne peut pas être annulée depuis cet écran."))return;
 const allowed=new Set(MERGEABLE_FIELDS.map(x=>x[0]));let copied=0;
 for(const key of chosen){if(!allowed.has(key)||String(target[key]||"").trim()||!String(source[key]||"").trim())continue;target[key]=source[key];copied++;}
 if(chosenCats.length){target.categories=[...new Set([...techniqueCategories(target),...chosenCats])];target.category=target.categories[0]||target.category;copied+=chosenCats.length;}
 const mediaAdded=await appendNewMediaByContent(target,media);
 if(!copied&&!mediaAdded){toast("Aucun élément sélectionné à transférer.");return;}
 target.updatedAt=Date.now();
 if(chosen.some(k=>["description","steps","objectives","technicalCues","commonMistakes","equipment","chinese","pinyin"].includes(k))||chosenCats.length){target.titleReviewFingerprint="";target.categoryReviewFingerprint="";}
 await saveTech(target);
 if(removeIndices.length){
  source.media=(source.media||[]).filter((m,index)=>!removeIndices.includes(index));
  source.updatedAt=Date.now();
  await saveTech(source);
 }
 toast(copied+" information(s) et "+mediaAdded+" média(s) copiés."+ (removeIndices.length?" "+removeIndices.length+" média(s) retirés de la fiche source après confirmation.":" La fiche source et ses médias sont conservés."));
 await openMergeReview(targetId,sourceId);
 await renderLibrary();
}
async function renderFavorites(){revokeViewObjectURLs("favorites");const items=(await allTech()).filter(t=>t.favorite&&!t.archivedAt);$("#favoritesGrid").innerHTML=items.length?items.map(card).join(""):'<div class="empty"><b>Aucun favori pour le moment.</b>Utilise l’étoile sur une fiche pour la retrouver ici.</div>';activateCardVideoPreviews($("#favoritesGrid"));}
async function editTechnique(id){
 const t=(await allTech()).find(x=>x.id===id);if(!t)return;go("add");const f=$("#techForm");f.dataset.editId=id;
 for(const key of ["name","chinese","pinyin","category","difficulty","description","steps","objectives","technicalCues","commonMistakes","equipment","sourceUrl","sourceFederation","sourceGrade","sourceDocument","sourcePage"]){const field=f.elements.namedItem(key);if(field)field.value=t[key]??"";}const selectedCats=techniqueCategories(t);f.querySelectorAll('input[name="categories"]').forEach(input=>input.checked=selectedCats.includes(input.value));$("#formCategory").value=selectedCats[0]||"";
 f.elements.tags.value=(t.tags||[]).join(", ");$("#analysisFeedback").textContent="Modification de la fiche. Les médias existants sont conservés ; les nouveaux fichiers seront ajoutés.";$("#pasteSourceText").value="";f.scrollIntoView({behavior:"smooth",block:"start"});
}
const activePdfDocuments=new Set(),activePdfLoadingTasks=new Set();
function cleanupPdfViewers(){
 for(const task of activePdfLoadingTasks){try{const result=task.destroy();if(result&&typeof result.catch==="function")result.catch(error=>console.warn("Arrêt chargement PDF",error));}catch(error){console.warn("Arrêt chargement PDF",error);}}
 activePdfLoadingTasks.clear();
 for(const pdf of activePdfDocuments){try{const result=pdf.destroy();if(result&&typeof result.catch==="function")result.catch(error=>console.warn("Nettoyage PDF",error));}catch(error){console.warn("Nettoyage PDF",error);}}
 activePdfDocuments.clear();
}
async function mountPdfViewer(host,blob,title="Document PDF"){
 if(!host||!blob)return;
 const fallback='<div class="pdf-reader-error"><b>Lecture intégrée indisponible</b><p>'+escapeHTML(title)+' · '+formatBytes(blob.size)+'</p><p>Le fichier original est conservé. Tu peux l’ouvrir dans un lecteur PDF externe.</p><a class="detail-file-link" target="_blank" rel="noopener" href="'+createViewObjectURL(blob)+'">Ouvrir le PDF séparément</a></div>';
 if(!window.pdfjsLib){host.innerHTML=fallback;return;}
 try{
  window.pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const data=await blob.arrayBuffer();if(!host.isConnected||currentView!=="detail")return;const loadingTask=window.pdfjsLib.getDocument({data});activePdfLoadingTasks.add(loadingTask);let pdf;try{pdf=await loadingTask.promise;}finally{activePdfLoadingTasks.delete(loadingTask);}if(!host.isConnected||currentView!=="detail"){await pdf.destroy();return;}activePdfDocuments.add(pdf);
  let page=1,scale=1,renderTask=null,renderToken=0;
  host.innerHTML='<div class="pdf-reader-toolbar"><button type="button" data-pdf-prev aria-label="Page précédente">‹</button><span data-pdf-page>Page 1 / '+pdf.numPages+'</span><button type="button" data-pdf-next aria-label="Page suivante">›</button><span class="pdf-reader-spacer"></span><button type="button" data-pdf-zoom-out aria-label="Réduire">−</button><button type="button" data-pdf-zoom-in aria-label="Agrandir">＋</button><button type="button" data-pdf-fit>Adapter</button></div><div class="pdf-reader-canvas-wrap"><canvas class="pdf-reader-canvas" aria-label="'+escapeHTML(title)+'"></canvas></div><div class="pdf-reader-foot" data-pdf-foot>'+pdf.numPages+' page(s) · Chargement…</div>';
  const canvas=host.querySelector("canvas"),ctx=canvas.getContext("2d"),pageLabel=host.querySelector("[data-pdf-page]"),foot=host.querySelector("[data-pdf-foot]");if(foot){foot.setAttribute("role","status");foot.setAttribute("aria-live","polite");}if(pageLabel)pageLabel.setAttribute("aria-live","polite");
  async function draw(){
   const token=++renderToken;
   if(renderTask){try{renderTask.cancel();}catch(e){}renderTask=null;}
   pageLabel.textContent="Page "+page+" / "+pdf.numPages;
   host.querySelector("[data-pdf-prev]").disabled=page<=1;host.querySelector("[data-pdf-next]").disabled=page>=pdf.numPages;
   foot.textContent="Rendu de la page "+page+" sur "+pdf.numPages+"…";
   try{
    const p=await pdf.getPage(page);if(token!==renderToken)return;
    const base=p.getViewport({scale:1}),wrap=host.querySelector(".pdf-reader-canvas-wrap");
    const fit=Math.max(.5,Math.min(2.2,(wrap.clientWidth-20)/base.width));
    const viewport=p.getViewport({scale:fit*scale});
    const deviceRatio=Math.min(window.devicePixelRatio||1,1.5),pixelBudget=16000000,area=Math.max(1,viewport.width*viewport.height),ratio=Math.min(deviceRatio,Math.sqrt(pixelBudget/area));
    canvas.width=Math.floor(viewport.width*ratio);canvas.height=Math.floor(viewport.height*ratio);
    canvas.style.width=Math.floor(viewport.width)+"px";canvas.style.height=Math.floor(viewport.height)+"px";
    ctx.setTransform(ratio,0,0,ratio,0,0);
    renderTask=p.render({canvasContext:ctx,viewport});
    await renderTask.promise;if(token!==renderToken)return;
    foot.textContent="Page "+page+" sur "+pdf.numPages;
   }catch(e){if(e?.name!=="RenderingCancelledException")foot.textContent="Impossible d’afficher cette page : "+(e.message||"erreur PDF");}
  }
  host.querySelector("[data-pdf-prev]").onclick=()=>{if(page>1){page--;draw();}};
  host.querySelector("[data-pdf-next]").onclick=()=>{if(page<pdf.numPages){page++;draw();}};
  host.querySelector("[data-pdf-zoom-in]").onclick=()=>{scale=Math.min(2.5,scale+.2);draw();};
  host.querySelector("[data-pdf-zoom-out]").onclick=()=>{scale=Math.max(.6,scale-.2);draw();};
  host.querySelector("[data-pdf-fit]").onclick=()=>{scale=1;draw();};
  await draw();
 }catch(e){if(!host.isConnected||currentView!=="detail")return;host.innerHTML=fallback;const errorText=host.querySelector(".pdf-reader-error");if(errorText)errorText.setAttribute("role","alert");console.error("Lecture PDF impossible",e);}
}
async function renderPathEditor(){
 const host=$("#pathEditor"),saved=$("#pathSavedList");if(!host||!saved)return;
 const currentName=$("#pathNameInput")?.value||"",currentLevel=pathDraftLevel||$("#pathLevelSelect")?.value||"debutant";
 pathDraftLevel=currentLevel;
 const all=(await allTech()).filter(t=>!t.archivedAt).sort((a,b)=>(a.name||"").localeCompare(b.name||"","fr"));
 const paths=new Map();
 for(const t of all)for(const p of Array.isArray(t.learningPathMemberships)?t.learningPathMemberships:[]){
  if(!paths.has(p.id))paths.set(p.id,{id:p.id,name:p.name||"Parcours sans titre",level:p.level||"debutant",items:[]});
  paths.get(p.id).items.push({t,order:Number(p.order)||0,objective:p.objective||""});
 }
 for(const p of paths.values())p.items.sort((a,b)=>a.order-b.order);
 const levelNames={debutant:"Débutant",intermediaire:"Intermédiaire",avance:"Avancé"};
 host.innerHTML='<div class="path-editor-card"><span class="eyebrow">CRÉATEUR DE PARCOURS</span><h2>'+(pathEditingId?"Modifier un parcours":"Créer un parcours")+'</h2><p>Choisis un niveau, ajoute les techniques et définis un objectif concret pour chaque étape.</p><label class="path-editor-label">Nom du parcours<input id="pathNameInput" maxlength="80" placeholder="Ex. Les clés de poignet" value="'+escapeHTML(currentName)+'"></label><label class="path-editor-label">Niveau de progression<select id="pathLevelSelect"><option value="debutant" '+(currentLevel==="debutant"?"selected":"")+'>Débutant</option><option value="intermediaire" '+(currentLevel==="intermediaire"?"selected":"")+'>Intermédiaire</option><option value="avance" '+(currentLevel==="avance"?"selected":"")+'>Avancé</option></select></label><div class="path-editor-add"><select id="pathTechniqueSelect"><option value="">Choisir une technique…</option>'+all.filter(t=>!pathDraft.includes(String(t.id))).map(t=>'<option value="'+escapeHTML(String(t.id))+'">'+escapeHTML(t.name||"Technique sans titre")+'</option>').join("")+'</select><button type="button" class="secondary-btn" data-path-add>Ajouter</button></div><ol class="path-draft-list">'+pathDraft.map((id,i)=>{const t=all.find(x=>String(x.id)===id);return t?'<li><div class="path-step-heading"><span>'+(i+1)+'</span><b>'+escapeHTML(t.name||"Sans titre")+'</b><div class="path-draft-actions"><button type="button" data-path-up="'+i+'" '+(i===0?"disabled":"")+' aria-label="Monter">↑</button><button type="button" data-path-down="'+i+'" '+(i===pathDraft.length-1?"disabled":"")+' aria-label="Descendre">↓</button><button type="button" data-path-remove="'+escapeHTML(id)+'" aria-label="Retirer">×</button></div></div><label class="path-objective-label">Objectif de cette étape<textarea rows="2" maxlength="240" data-path-objective="'+escapeHTML(id)+'" placeholder="Ex. Réaliser la clé lentement avec un contrôle du partenaire">'+escapeHTML(pathDraftObjectives[id]||"")+'</textarea></label></li>':"";}).join("")+'</ol><div class="path-editor-footer"><button type="button" class="secondary-btn" data-path-cancel>Annuler</button><button type="button" class="primary-btn" data-path-save '+(pathDraft.length<2?"disabled":"")+'>'+(pathEditingId?"Enregistrer les modifications":"Créer le parcours")+'</button></div><small>Au moins deux techniques. Les fiches, médias et relations fondamentaux/applications/variantes restent conservés.</small></div>';
 saved.innerHTML=paths.size?[...paths.values()].map(p=>'<article class="path-saved-card"><div><b>'+escapeHTML(p.name)+'</b><small>'+escapeHTML(levelNames[p.level]||"Débutant")+' · '+p.items.length+' étape(s)</small><ol class="path-saved-steps">'+p.items.map((x,i)=>'<li><b>'+(i+1)+'. '+escapeHTML(x.t.name||"Sans titre")+'</b>'+(x.objective?'<small>'+escapeHTML(x.objective)+'</small>':'')).join("")+'</ol></div><div class="path-saved-actions"><button type="button" class="secondary-btn" data-path-edit="'+escapeHTML(p.id)+'">Modifier</button><button type="button" class="secondary-btn" data-path-duplicate="'+escapeHTML(p.id)+'">Dupliquer</button><button type="button" class="secondary-btn" data-path-delete="'+escapeHTML(p.id)+'">Supprimer</button></div></article>').join(""):'<p>Aucun parcours personnalisé enregistré.</p>';
}
async function saveLearningPath(){
 const name=$("#pathNameInput")?.value.trim()||"",level=$("#pathLevelSelect")?.value||"debutant";
 if(!name){toast("Donne un nom au parcours.");return;}if(pathDraft.length<2){toast("Ajoute au moins deux techniques.");return;}
 const all=await allTech(),id=pathEditingId||("path-"+crypto.randomUUID()),changed=[];
 for(const t of all){const before=Array.isArray(t.learningPathMemberships)?t.learningPathMemberships:[],after=before.filter(p=>p.id!==id),order=pathDraft.indexOf(String(t.id));if(order>=0)after.push({id,name,level,order,objective:String(pathDraftObjectives[String(t.id)]||"").trim()});if(order>=0||after.length!==before.length){t.learningPathMemberships=after;changed.push(t);}}
 await saveTechniquesAtomically(changed);
 pathDraft=[];pathDraftObjectives={};pathEditingId="";pathDraftLevel="debutant";toast("Parcours enregistré.");await renderPathEditor();await renderLearningPaths();if($("#pathNameInput"))$("#pathNameInput").value="";
}
async function editLearningPath(id){
 const all=await allTech(),members=all.flatMap(t=>(t.learningPathMemberships||[]).filter(p=>p.id===id).map(p=>({id:String(t.id),order:p.order,name:p.name,level:p.level||"debutant",objective:p.objective||""}))).sort((a,b)=>a.order-b.order);
 pathEditingId=id;pathDraft=members.map(x=>x.id);pathDraftObjectives=Object.fromEntries(members.map(x=>[x.id,x.objective]));pathDraftLevel=members[0]?.level||"debutant";
 await renderPathEditor();$("#pathNameInput").value=members[0]?.name||"";
}
async function duplicateLearningPath(id){
 const all=await allTech(),members=all.flatMap(t=>(t.learningPathMemberships||[]).filter(p=>p.id===id).map(p=>({id:String(t.id),order:p.order,name:p.name,level:p.level||"debutant",objective:p.objective||""}))).sort((a,b)=>a.order-b.order);
 if(!members.length)return;
 pathEditingId="";pathDraft=members.map(x=>x.id);pathDraftObjectives=Object.fromEntries(members.map(x=>[x.id,x.objective]));pathDraftLevel=members[0].level;
 await renderPathEditor();$("#pathNameInput").value="Copie de "+(members[0].name||"Parcours");
 $("#pathEditor").scrollIntoView({behavior:"smooth",block:"start"});toast("Copie prête : tu peux modifier le nom, le niveau et les étapes avant de l’enregistrer.");
}
async function deleteLearningPath(id){if(!confirm("Supprimer ce parcours ? Les fiches et leurs médias seront conservés."))return;const all=await allTech(),changed=[];for(const t of all){const before=t.learningPathMemberships||[],after=before.filter(p=>p.id!==id);if(after.length!==before.length){t.learningPathMemberships=after;changed.push(t);}}await saveTechniquesAtomically(changed);if(pathEditingId===id){pathEditingId="";pathDraft=[];pathDraftObjectives={};}toast("Parcours supprimé.");await renderPathEditor();await renderLearningPaths();}

async function renderLearningPaths(){
 await renderPathEditor();
 const host=$("#learningPathsOverview"),summary=$("#pathOverviewSummary");if(!host||!summary)return;
 const all=(await allTech()).filter(t=>!t.archivedAt),byId=new Map(all.map(t=>[String(t.id),t]));
 const edges=[];
 for(const source of all){for(const link of Array.isArray(source.learningLinks)?source.learningLinks:[]){const target=byId.get(String(link.id));if(target&&String(source.id)!==String(target.id))edges.push({source,target,kind:["foundation","application","variant"].includes(link.kind)?link.kind:"foundation"});}}
 const adjacency=new Map(all.map(t=>[String(t.id),new Set()]));
 for(const e of edges){adjacency.get(String(e.source.id)).add(String(e.target.id));adjacency.get(String(e.target.id)).add(String(e.source.id));}
 const components=[],seen=new Set();
 for(const t of all){const id=String(t.id);if(seen.has(id)||!adjacency.get(id).size)continue;const stack=[id],members=[];seen.add(id);while(stack.length){const cur=stack.pop();members.push(byId.get(cur));for(const next of adjacency.get(cur)||[]){if(!seen.has(next)){seen.add(next);stack.push(next);}}}components.push(members);}
 const q=normalizeSearchText($("#pathSearchInput")?.value||"");
 const matching=components.map(members=>({members,edges:edges.filter(e=>members.some(t=>String(t.id)===String(e.source.id)))})).filter(c=>!q||c.members.some(t=>normalizeSearchText([t.name,techniqueCategories(t).join(" ")].join(" ")).includes(q)));
 const linkedIds=new Set(edges.flatMap(e=>[String(e.source.id),String(e.target.id)]));
 summary.innerHTML='<div><b>'+components.length+'</b><span>parcours relié(s)</span></div><div><b>'+linkedIds.size+'</b><span>techniques reliées</span></div><div><b>'+edges.length+'</b><span>relations définies</span></div>';
 if(!components.length){host.innerHTML='<div class="empty path-empty"><b>Aucun parcours pédagogique pour le moment.</b>Ouvre une fiche technique et utilise la section « Parcours technique » pour relier un fondamental à ses applications ou variantes.</div>';return;}
 if(!matching.length){host.innerHTML='<div class="empty"><b>Aucun parcours ne correspond.</b>Essaie un autre nom ou une autre catégorie.</div>';return;}
 const escape=t=>escapeHTML(String(t.id));
 const children=new Map();
 for(const e of edges){const key=String(e.target.id);if(!children.has(key))children.set(key,[]);children.get(key).push(e);}
 const relationName={foundation:"S’appuie sur ce fondamental",application:"Application",variant:"Variante"};
 const renderNode=(t,visited=new Set(),depth=0,incomingKind="")=>{
  const id=String(t.id);if(visited.has(id))return "";
  const nextVisited=new Set(visited);nextVisited.add(id);
  const descendants=(children.get(id)||[]).filter(e=>!nextVisited.has(String(e.source.id))).sort((a,b)=>(a.source.name||"").localeCompare(b.source.name||"","fr"));
  return '<li class="path-node"><div class="path-node-card"><div class="path-node-main"><span class="path-depth">N'+(depth+1)+'</span><button type="button" class="path-node-open" data-open="'+escape(t)+'"><b>'+escapeHTML(t.name||"Technique sans titre")+'</b><small>'+escapeHTML(techniqueCategories(t).join(" · ")||"Catégorie à déterminer")+'</small></button><button type="button" class="path-edit-link" data-open="'+escape(t)+'">Ouvrir la fiche ↗</button></div>'+(incomingKind?'<div class="path-relation-label"><span>'+escapeHTML(relationName[incomingKind])+'</span></div>':'')+'</div>'+(descendants.length?'<ul>'+descendants.map(e=>renderNode(e.source,nextVisited,depth+1,e.kind)).join("")+'</ul>':'')+'</li>';
 };
 host.innerHTML=matching.map((component,index)=>{
  const childIds=new Set(component.edges.map(e=>String(e.source.id)));
  let roots=component.members.filter(t=>!childIds.has(String(t.id)));
  if(!roots.length)roots=[...component.members].sort((a,b)=>(a.name||"").localeCompare(b.name||"","fr")).slice(0,1);
  const title=roots.length===1?(roots[0].name||"Parcours sans titre"):"Ensemble de techniques liées";
  return '<section class="learning-path-tree"><header><div><span class="eyebrow">PARCOURS '+String(index+1).padStart(2,"0")+'</span><h2>'+escapeHTML(title)+'</h2><p>'+component.members.length+' technique(s) · '+component.edges.length+' relation(s)</p></div><button type="button" class="secondary-btn" data-open="'+escape(roots[0])+'">Voir le fondamental</button></header><ul class="path-tree-roots">'+roots.map(t=>renderNode(t)).join("")+'</ul></section>';
 }).join("");
}
async function deleteTechniqueAndRelations(id){
 const all=await allTech(),changed=all.filter(t=>String(t.id)!==String(id)&&(Array.isArray(t.learningLinks)?t.learningLinks:[]).some(link=>String(link.id)===String(id)));
 await new Promise((resolve,reject)=>{
  let settled=false;const transaction=db.transaction(STORE,"readwrite"),store=transaction.objectStore(STORE);
  for(const t of changed){t.learningLinks=t.learningLinks.filter(link=>String(link.id)!==String(id));t.updatedAt=Date.now();store.put(t);}
  store.delete(id);
  const fail=error=>{if(settled)return;settled=true;reject(error||new Error("Suppression de la fiche impossible."));};
  transaction.oncomplete=()=>{if(settled)return;settled=true;resolve();};
  transaction.onerror=()=>fail(transaction.error);
  transaction.onabort=()=>fail(transaction.error||new Error("Suppression annulée ; aucune relation partiellement supprimée."));
 });
 librarySelectedIds.delete(String(id));
}
async function openDetail(id){
 cleanupPdfViewers();revokeViewObjectURLs("detail");currentDetailId=id;
 const t=(await allTech()).find(x=>x.id===id);if(!t)return;
 go("detail");
 const media=t.media||[];
 const videos=media.filter(m=>mediaKind(m)==="video");
 const images=media.filter(m=>mediaKind(m)==="image");
 const pdfs=media.filter(m=>mediaKind(m)==="pdf");
 const primaryVideo=videos[0]||null,primaryImage=!primaryVideo?images[0]||null:null;
 const videoUrl=primaryVideo?createViewObjectURL(primaryVideo.blob):"";
 const imageUrl=primaryImage?createViewObjectURL(primaryImage.blob):"";
 function formatTechniqueText(value){
 const lines=String(value||"").replace(/\r/g,"").split("\n");
 const out=[];let paragraph=[],list=[],listType="";
 const flushParagraph=()=>{if(paragraph.length){out.push('<p>'+paragraph.map(x=>escapeHTML(x)).join(" ")+'</p>');paragraph=[];}};
 const flushList=()=>{if(list.length){out.push('<'+listType+'>'+list.map(x=>'<li>'+escapeHTML(x)+'</li>').join("")+'</'+listType+'>');list=[];listType="";}};
 for(const raw of lines){
  const line=raw.trim();
  if(!line){flushParagraph();flushList();continue;}
  const numbered=line.match(/^(?:[0-9]+[.)]|[0-9]+\s*[-–])\s*(.+)$/);
  const bullet=line.match(/^(?:[-•▪◦*])\s*(.+)$/);
  if(numbered||bullet){
   flushParagraph();const nextType=numbered?"ol":"ul";
   if(list.length&&listType!==nextType)flushList();
   listType=nextType;list.push((numbered||bullet)[1].trim());continue;
  }
  flushList();paragraph.push(line);
 }
 flushParagraph();flushList();
 return out.join("");
}
 const panel=(title,value)=>value?'<section class="detail-panel"><h3>'+title+'</h3><div class="detail-prose">'+formatTechniqueText(value)+'</div></section>':"";
 const otherVideos=videos.slice(1).map((m,i)=>{const u=createViewObjectURL(m.blob);return '<div class="extra-media"><video controls playsinline preload="metadata" src="'+u+'"></video><small>'+escapeHTML(m.name||("Vidéo "+(i+2)))+'</small></div>';}).join("");
 const otherImages=images.filter(m=>m!==primaryImage).map((m,i)=>{const u=createViewObjectURL(m.blob);return '<div class="extra-media"><img loading="lazy" src="'+u+'" alt="Illustration '+(i+1)+'"><small>'+escapeHTML(m.name||("Image "+(i+1)))+'</small></div>';}).join("");
 const pdfViewerIds=pdfs.map((m,i)=>({m,id:"pdf-"+crypto.randomUUID().replace(/-/g,"")+i}));
 const pdfLinks=pdfViewerIds.map(({m,id})=>'<div class="embedded-pdf-card"><div class="embedded-pdf-title">'+escapeHTML(m.name||"Document PDF")+'</div><div class="embedded-pdf-viewer" id="'+id+'"></div></div>').join("");
 const nonVisual=media.filter(m=>!videos.includes(m)&&!images.includes(m)&&!pdfs.includes(m));
 const otherFiles=nonVisual.map(m=>{const u=createViewObjectURL(m.blob);return '<a class="detail-file-link" href="'+u+'" download="'+escapeHTML(m.name||"document")+'">'+escapeHTML(m.name||"Document associé")+'</a>';}).join("");
 const extraMedia=otherVideos+otherImages+pdfLinks+otherFiles;
 const allTechniques=await allTech(),currentTokens=new Set(techniqueSimilarityText(t));
 const relatedItems=allTechniques.filter(x=>String(x.id)!==String(t.id)&&!x.archivedAt).map(x=>{
  const sameCats=techniqueCategories(t).filter(c=>techniqueCategories(x).includes(c)).length;
  const otherTokens=new Set(techniqueSimilarityText(x));
  const shared=[...currentTokens].filter(w=>otherTokens.has(w)).length;
  const score=sameCats*8+shared*2+(normalizeSearchText(t.name)===normalizeSearchText(x.name)?-30:0);
  return {x,score,sameCats};
 }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,6);
 const relatedHtml=relatedItems.length?'<section class="related-techniques"><div class="related-heading"><h2>Techniques liées</h2><p>Même famille ou vocabulaire technique proche</p></div><div class="related-tech-grid">'+relatedItems.map(({x})=>'<button type="button" class="related-tech-card" data-open="'+escapeHTML(String(x.id))+'"><b>'+escapeHTML(x.name||"Technique sans titre")+'</b><span>'+escapeHTML(techniqueCategories(x).join(" · ")||"Technique")+'</span><small>'+escapeHTML(x.difficulty||"Difficulté non renseignée")+'</small></button>').join("")+'</div></section>':'';
  const learningAll=allTechniques;
  const learningKinds={foundation:"S'appuie sur le fondamental",application:"Est une application de",variant:"Est une variante de"};
  const learningLinks=Array.isArray(t.learningLinks)?t.learningLinks:[];
  const outgoing=learningLinks.map(link=>({link,target:learningAll.find(x=>String(x.id)===String(link.id)&&!x.archivedAt)})).filter(x=>x.target);
  const incoming=learningAll.flatMap(source=>(Array.isArray(source.learningLinks)?source.learningLinks:[]).filter(link=>String(link.id)===String(t.id)).map(link=>({source,link}))).filter(x=>!x.source.archivedAt);
  const learningCard=(item,kind,sourceId)=>'<div class="learning-link-card"><span class="learning-kind">'+escapeHTML(kind)+'</span><button type="button" class="learning-open" data-open="'+escapeHTML(String(item.id))+'"><b>'+escapeHTML(item.name||"Technique sans titre")+'</b><small>'+escapeHTML(techniqueCategories(item).join(" · ")||"Catégorie à déterminer")+'</small></button><button type="button" class="learning-remove" data-learning-remove="'+escapeHTML(String(sourceId))+'" data-learning-target-id="'+escapeHTML(String(item.id))+'" aria-label="Retirer ce lien">×</button></div>';
  const outgoingHtml=outgoing.map(({link,target})=>learningCard(target,learningKinds[link.kind]||"Liée à",t.id)).join("");
  const incomingHtml=incoming.map(({source,link})=>learningCard(source,link.kind==="application"?"Application de cette technique":link.kind==="variant"?"Variante de cette technique":"S'appuie sur cette technique",source.id)).join("");
  const targetOptions=learningAll.filter(x=>String(x.id)!==String(t.id)&&!x.archivedAt).sort((a,b)=>(a.name||"").localeCompare(b.name||"","fr")).map(x=>'<option value="'+escapeHTML(String(x.id))+'">'+escapeHTML(x.name||"Technique sans titre")+'</option>').join("");
  const learningHtml='<section class="learning-path-panel"><div class="learning-path-heading"><div><h2>Parcours technique</h2><p>Relie manuellement les fondamentaux, leurs applications et leurs variantes. Aucun lien n’est déduit automatiquement.</p></div></div>'+(outgoingHtml||incomingHtml?'<div class="learning-link-groups">'+(outgoingHtml?'<div class="learning-link-group"><h3>Cette technique est liée à</h3>'+outgoingHtml+'</div>':"")+(incomingHtml?'<div class="learning-link-group"><h3>Techniques qui lui sont rattachées</h3>'+incomingHtml+'</div>':"")+'</div>':'<p class="learning-empty">Aucun lien pédagogique défini pour le moment.</p>')+(targetOptions?'<div class="learning-add-row"><label>Technique à relier<select id="learningTargetSelect" data-learning-target>'+targetOptions+'</select></label><label>Relation<select id="learningKindSelect" data-learning-kind><option value="foundation">S’appuie sur le fondamental</option><option value="application">Est une application de</option><option value="variant">Est une variante de</option></select></label><button type="button" class="primary-btn" data-learning-add="'+escapeHTML(String(t.id))+'">Ajouter au parcours</button></div>':'')+'</section>';


 const hasExtra=!!(t.chinese||t.pinyin||t.description||t.steps||t.objectives||t.technicalCues||t.commonMistakes||t.equipment||(t.tags||[]).length||t.sourceUrl||t.sourceFederation||t.sourceDocumentTitle||extraMedia);
 const mediaMain=primaryVideo?'<div class="exercise-video-wrap"><video class="exercise-video" controls playsinline preload="metadata" src="'+videoUrl+'"></video></div>':primaryImage?'<div class="exercise-video-wrap exercise-image-wrap"><img class="exercise-main-image" src="'+imageUrl+'" alt="'+escapeHTML(t.name)+'"></div>':'<div class="exercise-no-media">Aucune vidéo enregistrée pour cet exercice.<br><small>Tu peux ajouter une vidéo en modifiant la fiche.</small></div>';
 $("#detailContent").innerHTML='<div class="exercise-detail-head"><div class="eyebrow">'+escapeHTML(techniqueCategories(t).join(" · ")||"Technique")+(t.difficulty?' · '+escapeHTML(t.difficulty):"")+'</div><h1>'+escapeHTML(t.name)+'</h1></div>'+mediaMain+(hasExtra?'<details class="exercise-extra"><summary><span>Afficher les informations complémentaires</span><span class="extra-chevron">＋</span></summary><div class="exercise-extra-content">'+(t.chinese||t.pinyin?'<div class="exercise-language">'+escapeHTML(t.chinese||"")+(t.chinese&&t.pinyin?' · ':"")+escapeHTML(t.pinyin||"")+'</div>':"")+panel("Description",t.description)+panel("Déroulement et consignes",t.steps)+panel("Objectifs / applications martiales",t.objectives)+panel("Points techniques / consignes",t.technicalCues)+panel("Erreurs fréquentes / corrections",t.commonMistakes)+panel("Matériel nécessaire",t.equipment)+((t.tags||[]).length?'<div class="detail-tags">'+t.tags.map(x=>'<span class="tag">'+escapeHTML(x)+'</span>').join("")+'</div>':"")+(extraMedia?'<section class="detail-panel"><h3>Autres médias et documents ('+media.length+')</h3><div class="extra-media-grid">'+extraMedia+'</div></section>':"")+'<section class="detail-panel"><h3>Source originale</h3>'+(t.sourceUrl?'<a class="source-link" href="'+escapeHTML(t.sourceUrl)+'" target="_blank" rel="noopener noreferrer">'+escapeHTML(t.sourceUrl)+'</a>':'<p>Aucune source externe renseignée.</p>')+(t.sourceFederation||t.sourceDocumentTitle?'<div class="source-reference"><b>Référence documentaire</b><br>'+escapeHTML(t.sourceFederation||"")+' · '+escapeHTML(t.sourceDocumentTitle||"")+'<br>'+escapeHTML(t.sourceGrade||"")+(t.sourcePage?' · page '+escapeHTML(t.sourcePage):"")+'</div>':"")+'</section></div></details>':'')+learningHtml+'<div class="form-actions exercise-actions"><button class="secondary-btn" id="deleteBtn">Supprimer la fiche</button><button class="secondary-btn" id="editDetail">Modifier la fiche</button><button class="primary-btn" id="favoriteDetail">'+(t.favorite?"Retirer des favoris":"Ajouter aux favoris")+'</button></div>'+relatedHtml;
 for(const entry of pdfViewerIds){const host=$("#"+entry.id);if(host)await mountPdfViewer(host,entry.m.blob,entry.m.name||t.name);}
 $("#deleteBtn").onclick=async()=>{if(confirm("Supprimer cette fiche et ses médias locaux ?")){await deleteTechniqueAndRelations(id);toast("Fiche supprimée et liens pédagogiques nettoyés");go("library");}};
 $("#editDetail").onclick=()=>editTechnique(id);
 $("#favoriteDetail").onclick=async()=>{t.favorite=!t.favorite;await saveTech(t);openDetail(id);};
}
let currentDetailId=null;
async function addLearningLink(sourceId){
 const targetId=$("#learningTargetSelect")?.value,kind=$("#learningKindSelect")?.value;
 if(!targetId||String(sourceId)===String(targetId)){toast("Choisis une autre technique.");return;}
 const all=await allTech(),source=all.find(x=>String(x.id)===String(sourceId)),target=all.find(x=>String(x.id)===String(targetId));
 if(!source||!target||source.archivedAt||target.archivedAt){toast("Cette technique n’est plus disponible.");return;}
 source.learningLinks=Array.isArray(source.learningLinks)?source.learningLinks:[];
 if(source.learningLinks.some(x=>String(x.id)===String(targetId))){toast("Ce lien existe déjà.");return;}
 const visited=new Set();
 const reachesSource=(id)=>{if(String(id)===String(sourceId))return true;if(visited.has(String(id)))return false;visited.add(String(id));const node=all.find(x=>String(x.id)===String(id));return (Array.isArray(node?.learningLinks)?node.learningLinks:[]).some(link=>reachesSource(link.id));};
 if(reachesSource(targetId)){toast("Ce lien créerait une boucle dans le parcours. Choisis une autre relation.");return;}
 source.learningLinks.push({id:target.id,kind:["foundation","application","variant"].includes(kind)?kind:"foundation",createdAt:Date.now()});
 source.updatedAt=Date.now();await saveTech(source);toast("Lien pédagogique ajouté.");openDetail(source.id);
}
async function removeLearningLink(sourceId,targetId){
 const source=(await allTech()).find(x=>String(x.id)===String(sourceId));if(!source)return;
 if(!confirm("Retirer ce lien pédagogique ? Les deux fiches et leurs médias seront conservés."))return;
 source.learningLinks=(Array.isArray(source.learningLinks)?source.learningLinks:[]).filter(x=>String(x.id)!==String(targetId));
 source.updatedAt=Date.now();await saveTech(source);toast("Lien pédagogique retiré.");openDetail(currentDetailId||source.id);
}
async function toggleFavorite(id){const t=(await allTech()).find(x=>x.id===id);if(!t)return;t.favorite=!t.favorite;await saveTech(t);if(currentView==="library")renderLibrary();else if(currentView==="favorites")renderFavorites();else renderHome();}
function techniqueSimilarityText(t){
 const parts=[t.name,t.chinese,t.pinyin,t.description,t.steps,t.objectives,t.technicalCues,t.commonMistakes,t.equipment,Array.isArray(t.tags)?t.tags.join(" "):t.tags].filter(Boolean);
 return normalizeSearchText(parts.join(" ")).split(/\s+/).filter(w=>w.length>2&&!["avec","dans","pour","sur","une","des","les","par","the","and","from","this","that"].includes(w));
}
function mediaIdentity(m){return normalizeSearchText(m?.name||"")+"|"+Number(m?.blob?.size||m?.size||0)+"|"+String(m?.type||"");}
function findSimilarTechnique(items,candidate,mediaFile=null){
 const candidateName=normalizeSearchText(candidate.name),candidateTokens=new Set(techniqueSimilarityText(candidate));let best=null;
 for(const item of items){
  if(String(item.id)===String(candidate.id)||item.archivedAt)continue;
  const itemName=normalizeSearchText(item.name),itemTokens=new Set(techniqueSimilarityText(item)),common=[...candidateTokens].filter(w=>itemTokens.has(w)).length;
  const contentRatio=common/Math.max(1,Math.min(candidateTokens.size,itemTokens.size));
  const nameParts=new Set(candidateName.split(" ").filter(Boolean)),itemNameParts=new Set(itemName.split(" ").filter(Boolean));
  const nameRatio=[...nameParts].filter(w=>itemNameParts.has(w)).length/Math.max(1,Math.min(nameParts.size,itemNameParts.size));
  const exactName=!!candidateName&&candidateName===itemName;
  const sameCategory=techniqueCategories(item).some(c=>techniqueCategories(candidate).includes(c));
  let score=0,reason="";
  if(exactName){score=sameCategory ? 0.99 : 0.94;reason="même titre";}
  else if(candidateTokens.size>=5&&itemTokens.size>=5&&contentRatio>=.78){score=.82+Math.min(.15,contentRatio*.15);reason="contenu technique très proche";}
  else if(nameRatio>=.8&&contentRatio>=.22&&candidateTokens.size>=5){score=.76;reason="titre proche et contenu commun";}
  if(score&&(!best||score>best.score))best={item,score,reason};
 }
 return best;
}
async function appendNewMediaByContent(target,media){
 let added=0;
 for(const entry of media||[]){
  const size=Number(entry?.blob?.size||entry?.size||0);let duplicate=false;
  if(size)for(const current of target.media||[]){
   const currentSize=Number(current?.blob?.size||current?.size||0);
   if(current?.blob&&currentSize===size&&await blobsHaveSameContent(current.blob,entry.blob)){duplicate=true;break;}
  }
  if(!duplicate){target.media=[...(target.media||[]),entry];added++;}
 }
 return added;
}
function appendNewMedia(target,media){
 const known=new Set((target.media||[]).map(mediaIdentity));let added=0;
 for(const entry of media||[]){const key=mediaIdentity(entry);if(!known.has(key)){target.media=[...(target.media||[]),entry];known.add(key);added++;}}
 return added;
}
async function findNewMediaByContent(target,media){
 const result=[];
 for(const entry of media||[]){
  const size=Number(entry?.blob?.size||entry?.size||0);let duplicate=false;
  for(const current of target.media||[]){
   const currentSize=Number(current?.blob?.size||current?.size||0);
   if(size&&currentSize===size&&entry?.blob instanceof Blob&&current?.blob instanceof Blob){
    if(await blobsHaveSameContent(current.blob,entry.blob)){duplicate=true;break;}
   }else if(mediaIdentity(current)===mediaIdentity(entry)){duplicate=true;break;}
  }
  if(!duplicate)result.push(entry);
 }
 return result;
}
async function handleSubmit(e){
 e.preventDefault();const f=e.currentTarget,fd=new FormData(f),editId=f.dataset.editId||"";
 const all=await allTech(),existing=all.find(t=>t.id===editId),name=String(fd.get("name")||"").trim(),category=String(fd.get("category")||"");const categories=[...new Set([...f.querySelectorAll('input[name="categories"]:checked')].map(x=>x.value).filter(x=>CATEGORIES.some(c=>c[0]===x)))];if(!categories.length&&category)categories.push(category);const primaryCategory=category||categories[0]||"";
 const normalize=s=>String(s||"").normalize("NFD").replace(/[\\u0300-\\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
 const duplicate=name?all.find(t=>t.id!==editId&&normalize(t.name)===normalize(name)&&techniqueCategories(t).some(x=>categories.includes(x))):null;
 if(duplicate&&!confirm("Une fiche de même nom existe déjà dans cette catégorie (« "+duplicate.name+" »). Enregistrer malgré tout ?"))return;
 const selectedDoc=(await allDocs()).find(d=>d.id===fd.get("sourceDocument"));
 const media=[...(existing?.media||[]),...[...f.elements.media.files].map(file=>({name:file.name,type:file.type,blob:file}))];
 const reviewFields=["name","category","chinese","pinyin","description","steps","objectives","technicalCues","commonMistakes","equipment"];const newReviewTags=String(fd.get("tags")||"").split(",").map(x=>x.trim()).filter(Boolean);const reviewInputChanged=!!existing&&(reviewFields.some(k=>String(existing[k]??"")!==String(k==="name"?name:fd.get(k)??""))||JSON.stringify(existing.tags||[])!==JSON.stringify(newReviewTags)||JSON.stringify((existing.media||[]).map(m=>m.name||""))!==JSON.stringify(media.map(m=>m.name||"")));const record={...(existing||{}),id:editId||crypto.randomUUID(),name:name||"À compléter",category:primaryCategory||"À déterminer",categories,titleReviewVersion:!existing||reviewInputChanged?0:(existing?.titleReviewVersion||0),titleReviewFingerprint:reviewInputChanged?"":(existing?.titleReviewFingerprint||""),titleReviewIgnoredFingerprint:reviewInputChanged?"":(existing?.titleReviewIgnoredFingerprint||""),chinese:String(fd.get("chinese")||"").trim(),pinyin:String(fd.get("pinyin")||"").trim(),difficulty:fd.get("difficulty"),description:String(fd.get("description")||"").trim(),steps:String(fd.get("steps")||"").trim(),objectives:String(fd.get("objectives")||"").trim(),technicalCues:String(fd.get("technicalCues")||"").trim(),commonMistakes:String(fd.get("commonMistakes")||"").trim(),equipment:String(fd.get("equipment")||"").trim(),tags:newReviewTags,sourceUrl:String(fd.get("sourceUrl")||"").trim(),sourceFederation:fd.get("sourceFederation"),sourceGrade:String(fd.get("sourceGrade")||"").trim(),sourceDocument:fd.get("sourceDocument"),sourceDocumentTitle:selectedDoc?.title||"",sourcePage:String(fd.get("sourcePage")||"").trim(),media,favorite:existing?.favorite||false,createdAt:existing?.createdAt||Date.now(),updatedAt:Date.now(),syncStatus:existing?.syncStatus||"local-only"};
 if(!existing){
  const similar=findSimilarTechnique(all,record);
  if(similar){
   const mediaAdded=await findNewMediaByContent(similar.item,record.media);
   if(mediaAdded.length&&confirm("Une fiche potentiellement identique existe déjà : « "+similar.item.name+" » ("+similar.reason+").\n\nOK : ajouter uniquement les nouveaux médias à cette fiche, sans modifier son titre ni son contenu.\nAnnuler : conserver une nouvelle fiche distincte.")){
    const count=await appendNewMediaByContent(similar.item,mediaAdded);similar.item.updatedAt=Date.now();await saveTech(similar.item);f.reset();delete f.dataset.editId;go("library");toast(count+" média(s) associé(s) à « "+similar.item.name+" ». Aucun contenu existant n'a été remplacé.");await renderLibrary();return;
   }
   if(!mediaAdded.length&&!confirm("Une fiche potentiellement identique existe déjà : « "+similar.item.name+" » ("+similar.reason+").\n\nCréer malgré tout une fiche distincte ?"))return;
  }
 }
 await saveTech(record);f.reset();delete f.dataset.editId;go("library");if(!existing||reviewInputChanged){const key=localStorage.getItem("wukong-gemini-api-key")||"";if(key){toast("Fiche enregistrée · création automatique du titre et classement…");autoEnrichImportedTechnique(record).then(result=>{if(result.quotaLimited)toast("Fiche enregistrée. Quota Gemini atteint : termine les vérifications plus tard dans Contrôle.");else if(result.errors.length)toast("Fiche enregistrée. Une partie de l’analyse IA reste à vérifier dans Contrôle.");else toast("Fiche enregistrée, titre et catégories vérifiés.");if(currentView==="library")renderLibrary();else renderHome();}).catch(error=>{console.warn("Automatisation après import",error);toast("Fiche enregistrée. Analyse IA à reprendre dans Contrôle.");});}else toast(existing?"Fiche mise à jour":"Fiche enregistrée · ajoute une clé Gemini pour le titre et le classement automatiques.");}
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
async function renderDocuments(){revokeViewObjectURLs("documents");const docs=await allDocs();$("#documentsList").innerHTML=docs.map(d=>`<article class="document-card"><div class="eyebrow">${escapeHTML(d.federation)}</div><h3>${escapeHTML(d.title)}</h3><div class="document-meta"><span>${escapeHTML(d.year)}</span><span>${d.pages?d.pages+" pages":"PDF"}</span><span>${escapeHTML(d.discipline||"")}</span></div><p>${escapeHTML(d.summary||"")}</p><p class="document-status">${d.file?"PDF enregistré sur cet appareil":"PDF à importer sur cet appareil"}</p><div class="document-actions">${d.file?`<button class="secondary-btn" data-open-doc="${escapeHTML(d.id)}">Consulter le PDF</button>`:""}<label class="secondary-btn">${d.file?"Remplacer le PDF":"Importer le PDF"}<input type="file" accept="application/pdf,.pdf" data-doc-file="${escapeHTML(d.id)}"></label></div></article>`).join("");const q=($("#extractSearch")?.value||"").toLowerCase();const found=SOURCE_EXTRACTS.map((x,i)=>({...x,index:i})).filter(x=>!q||[x.name,x.pinyin,x.description,x.steps,x.grade,x.category,x.document,x.federation].join(" ").toLowerCase().includes(q));$("#extractMeta").textContent=found.length+" extrait(s) visibles · "+SOURCE_EXTRACTS.length+" référence(s) intégrée(s)";$("#sourceExtracts").innerHTML=found.map(x=>`<article class="extract-card"><span class="extract-source">${escapeHTML(x.federation)} · ${escapeHTML(x.document)} · p. ${x.page}</span><h3>${escapeHTML(x.name)}</h3><p>${escapeHTML(x.description)}</p><small>${escapeHTML(x.grade)} · ${escapeHTML(x.category)}</small><button class="secondary-btn" data-prefill-extract="${x.index}">Préparer une fiche →</button></article>`).join("")||"<div class=empty>Aucun extrait correspondant.</div>";await setupDocumentOptions();}
async function attachDocumentFile(id,file){if(!file)return;const validation=await validatePdfFile(file);if(!validation.ok){toast("PDF refusé : "+validation.reason);return;}const d=(await allDocs()).find(x=>x.id===id);if(!d)return;d.file={name:file.name,type:file.type||"application/pdf",blob:file};d.updatedAt=Date.now();await saveDoc(d);toast("PDF enregistré sur cet appareil");renderDocuments();}
async function openDocument(id){
 const d=(await allDocs()).find(x=>x.id===id);if(!d?.file?.blob){toast("Importe d'abord le PDF sur cet appareil");return;}
 const view=$("#documentsList"),viewerId="federal-pdf-"+crypto.randomUUID().replace(/-/g,"");
 view.innerHTML='<div class="document-card document-reader-card" style="grid-column:1/-1"><button class="back-btn" id="backToDocs">← Retour aux documents</button><h3>'+escapeHTML(d.title)+'</h3><p>'+escapeHTML(d.federation)+' · '+escapeHTML(d.year)+'</p><div class="embedded-pdf-viewer" id="'+viewerId+'"></div></div>';
 $("#backToDocs").onclick=renderDocuments;await mountPdfViewer($("#"+viewerId),d.file.blob,d.title);
}
async function addNewDocument(){const title=$("#newDocTitle").value.trim(),file=$("#newDocFile").files[0];if(!title||!file){toast("Renseigne un titre et sélectionne un PDF");return;}const validation=await validatePdfFile(file);if(!validation.ok){toast("PDF refusé : "+validation.reason);return;}const d={id:crypto.randomUUID(),title,federation:$("#newDocFederation").value,discipline:$("#newDocDiscipline").value.trim(),year:$("#newDocYear").value.trim(),pages:null,summary:"Document ajouté par l'instructeur.",file:{name:file.name,type:file.type||"application/pdf",blob:file},createdAt:Date.now()};await saveDoc(d);$("#newDocTitle").value=$("#newDocDiscipline").value=$("#newDocYear").value=$("#newDocFile").value="";toast("Document ajouté");renderDocuments();}

function cleanTechniqueTitle(value){
 const s=String(value||"").replace(/\s+/g," ").replace(/^[\s:;,.–—-]+|[\s:;,.–—-]+$/g,"").trim();
 if(!s||s.length>75||s.length<3)return "";
 if(/^(video|vid|clip|export|fiche|document|scan|img|image|whatsapp|telegram|final|untitled|sans titre)(\s*[-_#]?\s*\d+)?$/i.test(s))return "";
 if(/https?:|www\.|\.(mp4|mov|pdf|jpg|png)$/i.test(s)||/^\d+[\s._-]*$/.test(s))return "";
 if(/^(présentation|contexte|description|étapes|deroulement|déroulement|objectifs|sommaire|introduction|conclusion|références|bibliographie|crédits?)$/i.test(s))return "";
 if(s.split(/\s+/).length>10||/[.!?].{12,}/.test(s))return "";
 return s.charAt(0).toLocaleUpperCase("fr-FR")+s.slice(1);
}
function parseBatchText(raw,filename=""){
 const source=String(raw||"").replace(/\r/g,"").replace(/[\u00a0\t]+/g," ").trim();
 const lines=source.split("\n").map(x=>x.trim()).filter(Boolean);
 const norm=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[’']/g," ").replace(/[^a-z0-9\u3400-\u9fff]+/g," ").replace(/\s+/g," ").trim();
 const labels={
  name:["nom de la technique","nom francais","nom français","intitule de la technique","intitulé de la technique","technique","nom","intitule","intitulé","titre de la technique"],
  chinese:["nom chinois","nom en chinois","caracteres chinois","caractères chinois","ecriture chinoise","écriture chinoise","chinois"],
  pinyin:["pinyin","romanisation","transcription pinyin"],
  category:["categorie","catégorie","categorie principale","catégorie principale","famille technique","famille","type de technique"],
  difficulty:["difficulte","difficulté","niveau technique","niveau de difficulte","niveau de difficulté"],
  description:["description technique","description du geste","principe technique","mecanisme technique","mécanisme technique","description","definition","définition","role technique","rôle technique"],
  steps:["etapes","étapes","deroulement","déroulement","execution","exécution","deroule technique","déroulé technique","mise en oeuvre","mise en œuvre","progression","séquence","sequence","enchaînement","enchainement"],
  objectives:["objectifs pedagogiques","objectifs pédagogiques","objectifs","objectif","but","application martiale","applications martiales","application","applications","finalite","finalité"],
  technicalCues:["points cles","points clés","points techniques","cles techniques","clés techniques","reperes techniques","repères techniques","conseils techniques","consignes techniques","criteres de reussite","critères de réussite"],
  commonMistakes:["erreurs frequentes","erreurs fréquentes","erreurs courantes","erreurs","corrections","fautes frequentes","fautes fréquentes","points de vigilance","points d attention","points d'attention"],
  equipment:["materiel necessaire","matériel nécessaire","materiel","matériel","equipement","équipement","armes et materiel","armes et matériel"]
 };
 const aliases={};for(const [key,arr] of Object.entries(labels))for(const alias of arr)aliases[norm(alias)]=key;
 const parseHead=line=>{
  const clean=line.replace(/^\s*(?:[-*•▪◦]+|\d+[.)-])\s*/,"").trim();
  const heading=norm(clean.replace(/[:：–—]+$/,""));
  if(["presentation","contexte","description du lieu","environnement","usage dans la collection","ce que la source ne precise pas","fidelite","commentaires","reactions","metadonnees","credits","credit","informations sur la publication","musique"].includes(heading))return {ignored:true};
  const m=clean.match(/^(.{2,65}?)(?:\s*[:：–—]\s*|\s{2,})(.*)$/);
  if(m){const key=aliases[norm(m[1])];if(key)return {key,value:m[2].trim()};}
  const key=aliases[norm(clean.replace(/[:：–—]+$/,""))];return key?{key,value:""}:null;
 };
 const fields={};let current=null;
 for(const line of lines){
  const hit=parseHead(line);
  if(hit?.ignored){current=null;continue;}
  if(hit){current=hit.key;if(hit.value)fields[current]=fields[current]?[fields[current],hit.value].join("\n"):hit.value;else if(fields[current]===undefined)fields[current]="";continue;}
  if(/réception en commentaires|commentaires? lus|traduit et attribué|simsek mustafa|will royster|selon les métadonnées audio|musique instrumentale|crédit\s*@|crédits?\s*@/i.test(line))continue;
  if(current){const value=line.replace(/^\s*(?:[-*•▪◦]+|\d+[.)-])\s*/,"").replace(/\s*\((?:images? vérifiées?|analyse stockée|geste déduit)[^)]*\)/gi,"").trim();if(value)fields[current]=fields[current]?[fields[current],value].join("\n"):value;}
 }
 const cleanValue=k=>String(fields[k]||"").trim();
 let name=cleanValue("name");
 if(!name){const title=lines.slice(0,5).join(" ");const match=title.match(/(?:encha[iî]nement\s+en|technique\s+de|technique\s+du|technique\s+des)\s+(.+?)(?:\s+r[ée]p[ée]t[ée].*|,\s*cr[ée]dit.*|\s+cr[ée]dit.*|$)/i);if(match)name=match[1].replace(/[.,;:]+$/,"").trim();}
 name=cleanTechniqueTitle(name);

 const chinese=cleanValue("chinese"),pinyin=cleanValue("pinyin");
 const difficultyRaw=cleanValue("difficulty"),difficultyNorm=norm(difficultyRaw);
 let difficulty="";
 if(/\b(debutant|beginner|initiation)\b/.test(difficultyNorm))difficulty="Débutant";
 else if(/\b(intermediaire|intermediate|moyen)\b/.test(difficultyNorm))difficulty="Intermédiaire";
 else if(/\b(avance|advanced|expert)\b/.test(difficultyNorm))difficulty="Avancé";
 let category=cleanValue("category"),categoryNorm=norm(category);
 const known=["Combat","Projections","Clés articulaires","Taolu","Fondamentaux","Exercices techniques","Échauffement","Préparation physique","Souplesse","Mobilité","Applications martiales","Armes traditionnelles"];
 category=known.find(c=>norm(c)===categoryNorm)||"";
 const nameNorm=norm(name);
 if(!category){
  if(/projection|balayage|chute|desequilibr|fauchage|roulade|sacrifice/.test(nameNorm))category="Projections";
  else if(/cle articulaire|cle de bras|clef|articulation|chin na|saisie/.test(nameNorm))category="Clés articulaires";
  else if(/taolu|forme codifiee|encha[iî]nement/.test(nameNorm))category="Taolu";
  else if(/baton|sabre|epee|arme|gun/.test(nameNorm))category="Armes traditionnelles";
  else if(/gong fang|fang fa|self defense|attaque|defense|sanshou|combat/.test(nameNorm))category="Applications martiales";
  else if(/souplesse|etirement/.test(nameNorm))category="Souplesse";
  else if(/mobilite/.test(nameNorm))category="Mobilité";
  else if(/echauffement/.test(nameNorm))category="Échauffement";
  else if(/preparation physique|renforcement|endurance/.test(nameNorm))category="Préparation physique";
 }
 return {name,category,difficulty,description:cleanValue("description"),steps:cleanValue("steps"),objectives:cleanValue("objectives"),technicalCues:cleanValue("technicalCues"),commonMistakes:cleanValue("commonMistakes"),equipment:cleanValue("equipment"),chinese,pinyin,text:source,hasMartial:!!(cleanValue("name")||cleanValue("steps")||cleanValue("objectives")||cleanValue("technicalCues")||cleanValue("commonMistakes")||chinese||pinyin)};
}
function batchStem(n){return String(n).split(/[\\/]/).pop().replace(/\.[^.]+$/,"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();}
function batchPathKey(file){return String(file.webkitRelativePath||file.name).replace(/\.[^.]+$/,"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\\/g,"/").replace(/[^a-z0-9/]+/g," ").replace(/\/+/g,"/").trim();}
function buildExactPdfPathReconciliationPreview(jobs=[]){
 const videoRows=[],candidateRows=[],countPaths=rows=>{const counts=new Map();for(const row of rows)counts.set(row.pathKey,(counts.get(row.pathKey)||0)+1);return counts;};
 for(const job of Array.isArray(jobs)?jobs:[]){
  if(!job||job.imported||job.kind==="orphan-pdf"||!job.video)continue;
  const rawVideoPath=String(job.video.webkitRelativePath||"").trim(),videoKey=rawVideoPath?batchPathKey({webkitRelativePath:rawVideoPath}):"";
  videoRows.push({jobId:String(job.id),pathKey:videoKey,hasPath:!!videoKey});
  const candidates=[
   {item:job.pdf,role:"pdf"},
   ...(Array.isArray(job.pdfs)?job.pdfs.map(item=>({item,role:"pdfs"})):[]),
   ...(Array.isArray(job.pdfCandidates)?job.pdfCandidates.map(item=>({item,role:"pdfCandidates"})):[]),
   ...(Array.isArray(job.cleanupMetas)?job.cleanupMetas.map(item=>({item,role:"cleanupMetas"})):[]),
   ...(Array.isArray(job.repairHistory)?job.repairHistory.flatMap(entry=>(Array.isArray(entry?.changes)?entry.changes:[]).flatMap(change=>[{item:change?.oldMeta,role:"repair-old"},{item:change?.newMeta,role:"repair-new"}])):[])
  ];
  const seen=new Set();
  for(const entry of candidates){
   const item=entry.item,meta=item?.meta||item;
   const rawPath=String(meta?.webkitRelativePath||"").trim(),pathKey=rawPath?batchPathKey({webkitRelativePath:rawPath}):"";
   if(!pathKey)continue;
   const identity=String(meta?.sourceId||item?.sourceId||[meta?.name||item?.name||"",meta?.size||item?.size||"",pathKey].join("|"));
   if(seen.has(identity))continue;
   seen.add(identity);
   candidateRows.push({jobId:String(job.id),role:entry.role,name:String(item?.name||meta?.name||""),pathKey,hasPath:true,sourceId:meta?.sourceId??item?.sourceId??null});
  }
 }
 const videoCounts=countPaths(videoRows.filter(row=>row.hasPath)),candidateCounts=countPaths(candidateRows.filter(row=>row.hasPath));
 const proposals=[],ambiguous=[],withoutPath=videoRows.filter(row=>!row.hasPath).length;
 for(const video of videoRows){
  if(!video.hasPath)continue;
  const matches=candidateRows.filter(row=>row.hasPath&&row.pathKey===video.pathKey);
  if(!matches.length)continue;
  if(videoCounts.get(video.pathKey)!==1||candidateCounts.get(video.pathKey)!==1||matches.length!==1||matches[0].jobId!==video.jobId){
   ambiguous.push({jobId:video.jobId,pathKey:video.pathKey,reason:videoCounts.get(video.pathKey)!==1?"chemin vidéo dupliqué":candidateCounts.get(video.pathKey)!==1||matches.length!==1?"PDF candidat partagé ou dupliqué":"candidat conservé dans une autre tâche"});
   continue;
  }
  proposals.push({jobId:video.jobId,role:matches[0].role,name:matches[0].name,pathKey:video.pathKey});
 }
 return {videoTasks:videoRows.length,candidates:candidateRows.length,proposals,ambiguous,withoutPath,unmatched:videoRows.filter(video=>video.hasPath&&!candidateRows.some(row=>row.hasPath&&row.pathKey===video.pathKey)).length,readOnly:true};
}
function batchNameTokens(file){
 return new Set(batchStem(file.name).split(/\s+/).filter(x=>x.length>1&&!["video","vid","pdf","fiche","technique","document","final","copie"].includes(x)));
}
function batchNumberTokens(file){
 const raw=String(file.webkitRelativePath||file.name).replace(/\\/g,"/").toLowerCase();
 return new Set(raw.match(/\d{1,4}/g)||[]);
}
function batchFolderTokens(file){
 const folder=batchFolderKey(file);
 return new Set(folder.split(/[\s/]+/).filter(token=>token.length>2&&!/^\d+$/.test(token)&&!["video","videos","pdf","fiches","documents","technique","techniques","export","copie"].includes(token)));
}
function batchFolderKey(file){
 const raw=String(file.webkitRelativePath||file.name).replace(/\\/g,"/");
 return raw.includes("/")?batchPathKey({name:raw.slice(0,raw.lastIndexOf("/"))}):"";
}
function suggestTechniqueForOrphanPdf(pdfName,techniques){
 const ignored=new Set(["video","vid","pdf","fiche","technique","document","final","copie","scan","export","wukong","kung","fu","shaolin","muse"]);
 const tokens=value=>new Set(batchStem(value).split(/\\s+/).filter(token=>token.length>2&&!ignored.has(token)));
 const source=tokens(pdfName);if(!source.size)return null;
 const ranked=techniques.map(technique=>{
  const target=tokens(technique.name||"");if(!target.size)return null;
  const common=[...source].filter(token=>target.has(token)).length;
  const dice=2*common/(source.size+target.size);
  const exact=batchStem(pdfName)===batchStem(technique.name||"");
  return {technique,common,dice,exact};
 }).filter(Boolean).sort((a,b)=>Number(b.exact)-Number(a.exact)||b.dice-a.dice||b.common-a.common);
 const best=ranked[0],second=ranked[1];
 if(!best||(!best.exact&&(best.common<2||best.dice<.55)))return null;
 if(!best.exact&&second&&best.dice-second.dice<.14)return null;
 return {technique:best.technique,confidence:best.exact?1:best.dice,reason:best.exact?"nom identique":"plusieurs mots communs"};
}
function matchingFile(video,files){
 // Les rapprochements automatiques restent dans la même source : deux ZIP différents ne partagent jamais leurs candidats, même si leurs noms de fichiers sont identiques.
 const candidates=video.wukongArchiveId?files.filter(file=>file.wukongArchiveId===video.wukongArchiveId):files.filter(file=>!file.wukongArchiveId);
 const pathKey=batchPathKey(video),nameKey=batchStem(video.name);
 let hits=candidates.filter(f=>batchPathKey(f)===pathKey);
 if(hits.length===1)return {file:hits[0],method:"chemin exact",score:1};
 if(hits.length>1)return {file:null,ambiguous:true,count:hits.length,candidates:hits,method:"plusieurs chemins identiques"};
 // Prioriser le dossier avant le nom global : des archives peuvent contenir
 // des centaines de fichiers "fiche.pdf" dans des sous-dossiers distincts.
 const sameFolderKey=batchFolderKey(video);
 let scoringCandidates=candidates,folderHits=[];
 if(sameFolderKey){
  folderHits=candidates.filter(file=>batchFolderKey(file)===sameFolderKey);
  if(folderHits.length===1)return {file:folderHits[0],method:"document unique du même dossier",score:.96,needsConfirmation:true};
  if(folderHits.length>1)scoringCandidates=folderHits;
 }
 hits=candidates.filter(f=>batchStem(f.name)===nameKey);
 if(hits.length===1)return {file:hits[0],method:"nom exact",score:1};
 if(hits.length>1){
  const localExact= sameFolderKey?hits.filter(file=>batchFolderKey(file)===sameFolderKey):[];
  if(localExact.length===1)return {file:localExact[0],method:"nom exact dans le même dossier",score:1,needsConfirmation:true};
  const unresolved=localExact.length?localExact:hits;
  return {file:null,ambiguous:true,count:unresolved.length,candidates:unresolved,method:localExact.length?"plusieurs noms identiques dans le même dossier":"plusieurs noms identiques"};
 }
 const sourceTokens=batchNameTokens(video),sourceNumbers=batchNumberTokens(video),sourceFolders=batchFolderTokens(video);
 if(!sourceTokens.size)return {file:null,method:"aucune correspondance"};
 const sourceFolder=batchFolderKey(video);
 const ranked=scoringCandidates.map(file=>{
  const tokens=batchNameTokens(file),common=[...sourceTokens].filter(token=>tokens.has(token)).length;
  const dice=2*common/Math.max(1,sourceTokens.size+tokens.size),sharedNumbers=[...sourceNumbers].filter(number=>batchNumberTokens(file).has(number)),sharedFolders=[...sourceFolders].filter(token=>batchFolderTokens(file).has(token));
  const folder=sourceFolder&&sourceFolder===batchFolderKey(file),numberMatch=common>=1&&sharedNumbers.length>0&&dice>=.42;
  const score=Math.min(1,dice+(numberMatch?0.14:0)+Math.min(.08,sharedFolders.length*.04)+(folder ? .12 : 0));
  return {file,score,dice,common,folder,sharedNumbers,sharedFolders,numberMatch};
 }).filter(x=>x.dice>=.72||x.numberMatch).sort((a,b)=>b.score-a.score||b.common-a.common);
 if(!ranked.length){
  if(folderHits.length>1)return {file:null,ambiguous:true,count:folderHits.length,candidates:folderHits,method:"plusieurs documents du même dossier"};
  return {file:null,method:"aucune correspondance fiable"};
 }
 const best=ranked[0],second=ranked[1];
 if(second&&best.score-second.score<.12){
  const close=ranked.filter(x=>best.score-x.score<.12);
  return {file:null,ambiguous:true,count:close.length,candidates:close.map(x=>x.file),method:"plusieurs noms proches"};
 }
 if(best.dice<.78&&!best.numberMatch)return {file:null,method:"correspondance trop incertaine"};
 const method=best.numberMatch?"identifiant commun + nom proche":best.folder?"nom proche dans le même dossier":"nom proche";
 return {file:best.file,method:method+" à confirmer",score:best.score,needsConfirmation:true};
}
async function extractPdfText(file,onProgress){
 if(!window.pdfjsLib)throw Error("Le lecteur PDF n’est pas chargé. Vérifie la connexion Internet puis recharge l’application.");
 pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
 let loadingTask=null,pdf=null;
 try{
  const bytes=new Uint8Array(await file.arrayBuffer());
  loadingTask=pdfjsLib.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,stopAtErrors:false});
  pdf=await loadingTask.promise;
  const pages=[];
  for(let n=1;n<=pdf.numPages;n++){
   if(typeof onProgress==="function")onProgress(n,pdf.numPages);
   const page=await pdf.getPage(n);
   try{
    const content=await page.getTextContent({includeMarkedContent:false});
    const rowsByY=new Map();
    for(const item of content.items){
     if(!item.str||!item.str.trim())continue;
     const y=Number(item.transform?.[5]||0),bucket=Math.round(y/2),key=String(bucket);
     let row=rowsByY.get(key);
     if(!row){row={y,parts:[]};rowsByY.set(key,row);}
     row.parts.push({x:Number(item.transform?.[4]||0),text:item.str});
    }
    const rows=[...rowsByY.values()].sort((a,b)=>b.y-a.y);
    pages.push(rows.map(row=>row.parts.sort((a,b)=>a.x-b.x).map(part=>part.text).join(" ").replace(/\s+/g," ").trim()).filter(Boolean).join("\n"));
   }finally{if(typeof page.cleanup==="function")page.cleanup();}
  }
  return pages.join("\n\n").trim();
 }catch(error){
  console.error("Erreur de lecture PDF",file?.name,error);
  throw new Error("Lecture impossible ("+(error?.message||"document illisible")+")");
 }finally{
  try{if(pdf&&typeof pdf.cleanup==="function")pdf.cleanup();}catch(e){}
  try{if(loadingTask)await loadingTask.destroy();}catch(e){}
 }
}
const PDF_MARTIAL_PROMPT="Tu es un assistant qui prépare des fiches techniques pour une bibliothèque d'arts martiaux. Lis le PDF et conserve UNIQUEMENT les informations utiles à la compréhension, à l'exécution et à l'enseignement de la technique martiale. IGNORE systématiquement : description du lieu, salle, tapis, décor, couleurs, affiches, personnes en arrière-plan, vêtements sans intérêt technique, ambiance, musique, durée/poids/résolution du fichier, métadonnées, légende promotionnelle, crédits détaillés, commentaires des internautes, réactions, classement dans une collection, comparaison avec d'autres vidéos, historique du lot, mentions de traitement/analyse, et paragraphes expliquant ce que la source ne précise pas. N'utilise jamais ces éléments pour remplir description, étapes ou points techniques. Garde seulement un crédit court et le lien source dans les champs de source de l'application, pas dans la fiche technique. Retourne un JSON strict avec les clés name, category, description, steps, objectives, technicalCues, commonMistakes, equipment, chinese, pinyin. name = nom de la technique seulement ; si le nom officiel n'est pas donné, propose un intitulé descriptif court uniquement si le geste est clairement identifiable, sans le présenter comme nom officiel. category = famille martiale pertinente uniquement si elle est certaine ; sinon vide. description = une ou deux phrases maximum décrivant le geste, le principe ou le mécanisme martial, sans décor ni contexte extérieur. steps = étapes concrètes et ordonnées du mouvement, en formulations courtes. objectives = finalité martiale explicitement présente, sinon vide. technicalCues = placements, saisies, directions, déséquilibres, timing, appuis et points d'attention utiles à l'exécution. commonMistakes = erreurs et corrections uniquement si elles sont réellement documentées ; une critique de commentaire utilisateur n'est pas une erreur technique établie. equipment = matériel indispensable à l'exercice uniquement, pas le matériel visible dans la salle. Les champs steps, objectives, technicalCues, commonMistakes et equipment sont des tableaux de chaînes ; les autres champs sont des chaînes. Si un élément n'est pas clairement visible ou écrit, renvoie une chaîne vide ou un tableau vide. Ne complète jamais avec des connaissances générales et n'invente aucune saisie, position des pieds, nom chinois, pinyin, niveau ou correction. Distingue clairement les faits observés des interprétations ; si un intitulé est déduit, indique-le brièvement dans description ou name sans le présenter comme officiel. Ne traite et n'analyse jamais la vidéo : seul le PDF est fourni.";
async function fetchWithTimeout(url,options={},timeoutMs=45000){const controller=new AbortController(),external=options.signal;let timedOut=false;const onExternalAbort=()=>controller.abort();if(external?.aborted)controller.abort();else external?.addEventListener("abort",onExternalAbort,{once:true});const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);try{return await fetch(url,{...options,signal:controller.signal});}catch(error){if(external?.aborted)throw new DOMException("Analyse interrompue","AbortError");if(timedOut)throw new Error("Gemini HTTP 504 : délai d’attente dépassé après "+Math.round(timeoutMs/1000)+" secondes.");throw error;}finally{clearTimeout(timer);external?.removeEventListener("abort",onExternalAbort);}}
async function geminiGenerateWithRetry(url,options={},signal,timeoutMs=60000){let lastError;for(let attempt=0;attempt<4;attempt++){if(signal?.aborted)throw new DOMException("Analyse interrompue","AbortError");try{const response=await fetchWithTimeout(url,{...options,signal},timeoutMs);if(response.ok)return response;const body=await response.json().catch(()=>({})),error=new Error("Gemini HTTP "+response.status+" : "+(body.error?.message||"requête refusée"));if(response.status===429)throw error;if(![500,502,503,504].includes(response.status))throw error;lastError=error;}catch(error){if(error?.name==="AbortError"||signal?.aborted||/Gemini HTTP 429/.test(String(error?.message||"")))throw error;lastError=error;if(!/Gemini HTTP (500|502|503|504)/.test(String(error.message||"")))throw error;}if(attempt<3)await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,1000*Math.pow(2,attempt));if(signal){const abort=()=>{clearTimeout(timer);reject(new DOMException("Analyse interrompue","AbortError"));};if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});}});}throw lastError||new Error("Échec temporaire de Gemini.");}
function parseAIJson(raw){let s=String(raw||"").replace(/^\s*\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60\s*$/,"").trim();const i=s.indexOf("{"),j=s.lastIndexOf("}");if(i<0||j<=i)throw Error("La réponse Gemini ne contient pas de JSON exploitable");return JSON.parse(s.slice(i,j+1));}
function aiText(result){return result?.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("\n")||result?.output_text||"";}
async function geminiUploadPdf(file,key,signal){const init=await fetchWithTimeout("https://generativelanguage.googleapis.com/upload/v1beta/files?key="+encodeURIComponent(key),{method:"POST",headers:{"X-Goog-Upload-Protocol":"resumable","X-Goog-Upload-Command":"start","X-Goog-Upload-Header-Content-Length":String(file.size),"X-Goog-Upload-Header-Content-Type":"application/pdf","Content-Type":"application/json"},body:JSON.stringify({file:{display_name:file.name}}),signal},45000);if(!init.ok)throw Error("Gemini initialisation upload HTTP "+init.status);const url=init.headers.get("x-goog-upload-url");if(!url)throw Error("Adresse de transfert Gemini absente");const sent=await fetchWithTimeout(url,{method:"POST",headers:{"X-Goog-Upload-Offset":"0","X-Goog-Upload-Command":"upload, finalize","Content-Type":"application/pdf"},body:file,signal},120000);const body=await sent.json(),f=body.file||body;if(!sent.ok||!f.name||!f.uri)throw Error("Transfert PDF Gemini HTTP "+sent.status);let ready=f;for(let n=0;n<30&&ready.state!=="ACTIVE";n++){if(signal?.aborted)throw new DOMException("Analyse interrompue","AbortError");if(ready.state==="FAILED")throw Error("Gemini n’a pas réussi à traiter le PDF");await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,2000);if(signal){const abort=()=>{clearTimeout(timer);reject(new DOMException("Analyse interrompue","AbortError"));};if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});}});const poll=await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/"+ready.name+"?key="+encodeURIComponent(key),{signal},30000),meta=await poll.json();if(!poll.ok)throw Error("Statut PDF Gemini HTTP "+poll.status);ready=meta.file||meta;}if(ready.state!=="ACTIVE")throw Error("Délai dépassé pendant le traitement du PDF");return ready;}
async function geminiDeletePdf(file,key){if(file?.name)try{await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/"+file.name+"?key="+encodeURIComponent(key),{method:"DELETE"},8000);}catch(e){console.warn("Suppression du PDF temporaire Gemini impossible",e);}}
async function analyzePdfWithGemini(file,key,signal){let uploaded=null;try{uploaded=await geminiUploadPdf(file,key,signal);const response=await geminiGenerateWithRetry("https://generativelanguage.googleapis.com/v1beta/models/"+getGeminiModel()+":generateContent?key="+encodeURIComponent(key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:PDF_MARTIAL_PROMPT},{fileData:{mimeType:"application/pdf",fileUri:uploaded.uri}}]}],generationConfig:{responseMimeType:"application/json",temperature:0.1}})},signal,60000);return parseAIJson(aiText(await response.json()));}finally{await geminiDeletePdf(uploaded,key);}}
function applyPdfAI(q,data){
 const toText=v=>Array.isArray(v)?v.filter(x=>x!=null&&String(x).trim()).map(String).join("\n"):v==null?"":String(v).trim();
 const keys=["name","category","description","steps","objectives","technicalCues","commonMistakes","equipment","chinese","pinyin"];
 const next={...q.parsed};
 for(const k of keys){if(Object.prototype.hasOwnProperty.call(data||{},k))next[k]=toText(data[k]);}
 const validCats=["Combat","Projections","Clés articulaires","Taolu","Fondamentaux","Exercices techniques","Échauffement","Préparation physique","Souplesse","Mobilité","Applications martiales","Armes traditionnelles"];
 if(!validCats.includes(next.category))next.category=q.parsed.category||"";
 next.difficulty="";
 q.aiResult=data;q.parsed={...next,hasMartial:!!(next.name||next.steps||next.objectives||next.technicalCues||next.commonMistakes||next.chinese||next.pinyin)};
}

function isWeakSavedTitle(value){
 const raw=String(value||"").trim(),n=raw.toLocaleLowerCase("fr-FR");
 if(!raw)return true;
 if(cleanTechniqueTitle(raw)!==raw)return true;
 if(/^(?:img|dsc|pxl|mvimg|whatsapp|video|vid|clip|export|document|scan|capture|screenshot|untitled|sans titre|final|new file|file)[\s_-]*\d*/i.test(n))return true;
 if(/\.(?:mp4|mov|m4v|webm|avi|mkv|pdf|jpg|jpeg|png)$/i.test(n)||/^(?:\d{6,}|[a-f0-9]{12,})$/i.test(n))return true;
 if(["exercice","technique","technique martiale","arts martiaux","martial arts","combat","video","vidéo","document","sans nom","à compléter","a completer"].includes(n))return true;
 if(raw.split(/\s+/).length>10||raw.length>75)return true;
 return false;
}
function titleCandidateFromTechnique(t){
 const sources=[];
 if(t.geminiPdfAnalysis&&typeof t.geminiPdfAnalysis==="object"&&t.geminiPdfAnalysis.name)sources.push({value:t.geminiPdfAnalysis.name,source:"analyse PDF enregistrée"});
 for(const [key,label] of [["pdfExtractedText","texte du PDF"],["sourceDescriptorText","descriptif associé"]]){
  if(typeof t[key]==="string"&&t[key].trim())sources.push({value:parseBatchText(t[key],"").name,source:label});
 }
 for(const s of sources){const candidate=cleanTechniqueTitle(s.value);if(candidate&&!isWeakSavedTitle(candidate)&&candidate.toLowerCase()!==String(t.name||"").trim().toLowerCase())return {name:candidate,source:s.source};}
 return null;
}
const TITLE_REVIEW_PROMPT="Tu es spécialiste des arts martiaux et rédacteur français. Ta mission prioritaire est de trouver un titre exploitable pour chaque fiche, pas de laisser le titre vide par prudence excessive. Examine dans cet ordre : 1) description, 2) points techniques / consignes, 3) déroulement / étapes, 4) objectifs / applications martiales, 5) erreurs et corrections, 6) mots-clés, 7) titre actuel et autres champs. Si le titre actuel est vide, générique ou en anglais, exploite obligatoirement ces champs pour identifier le geste. Déduis un intitulé descriptif simple à partir des informations confirmées : action + contexte/cible lorsque c’est présent. Exemples : Projection sur saisie de coup de pied circulaire ; Clé de poignet sur saisie ; Clé d’épaule arrière ; Coup de pied circulaire ; Balayage intérieur ; Dégagement sur saisie de poignet ; Contrôle au sol après projection. Si la description ou les points techniques décrivent clairement le mouvement, formule un titre même si aucun champ name n’est renseigné. Ne renvoie un titre vide que si aucun champ ne permet réellement d’identifier une action ou une famille technique. N’invente jamais une saisie, cible, direction ou précision absente. Un titre généralement de 3 à 8 mots, naturel, simple et facile à rechercher. Si le titre actuel est anglais, traduis-le simplement et fidèlement ; si la description ou les points techniques donnent un contexte confirmé, tu peux préciser le titre à partir de ces éléments. Exemples : Front Kick → Coup de pied de face ; Roundhouse Kick → Coup de pied circulaire ; Wrist Lock → Clé de poignet ; Armbar → Clé de bras ; Footwork Drill → Exercice de déplacement. Conserve un titre français déjà clair et fidèle, sauf si les champs techniques permettent de le préciser utilement. Les noms chinois, pinyin et noms officiels longs restent dans leurs champs dédiés. Ignore les lieux, métadonnées, noms de fichiers, auteurs et légendes sans rapport. Base-toi sur les informations écrites et PDF uniquement, jamais sur la vidéo. Réponds uniquement en JSON strict avec les clés suggested_title, title_type (official, descriptive, unchanged ou unknown), confidence (high, medium ou low), reason. Titre actuel : "
function techniqueContextText(t){
 const fields=[["Titre actuel",t.name],["Catégorie",t.category],["Nom chinois",t.chinese],["Pinyin",t.pinyin],["Description",t.description],["Déroulement",t.steps],["Objectifs / applications",t.objectives],["Points techniques",t.technicalCues],["Erreurs / corrections",t.commonMistakes],["Matériel",t.equipment],["Mots-clés",Array.isArray(t.tags)?t.tags.join(", "):""],["Texte PDF extrait",t.pdfExtractedText],["Texte source",t.sourceDescriptorText],["Noms des documents associés",(t.media||[]).map(m=>m.name).filter(Boolean).join(" ; ")]];
 return fields.filter(x=>String(x[1]||"").trim()).map(x=>x[0]+" : "+String(x[1]).trim()).join("\n").slice(0,24000);
}
function evidenceValueText(value){
 if(value==null)return "";
 if(typeof value==="string"||typeof value==="number")return String(value).trim();
 if(Array.isArray(value))return value.map(evidenceValueText).filter(Boolean).join(" ; ");
 if(typeof value==="object"){
  if(value instanceof Blob)return "";
  return Object.entries(value).map(([k,v])=>k+" : "+evidenceValueText(v)).filter(x=>!/:\s*$/.test(x)).join(" ; ");
 }
 return "";
}
function techniqueEvidenceText(t){
 const priority=[
  ["Description",t.description],["Points techniques",t.technicalCues],["Points techniques complémentaires",t.technicalPoints],["Points techniques (autre champ)",t.pointsTechniques],["Consignes",t.instructions],["Déroulement",t.steps],["Étapes",t.etapes],["Objectifs / applications",t.objectives],["Erreurs / corrections",t.commonMistakes],["Mots-clés",t.tags],["Texte PDF extrait",t.pdfExtractedText],["Texte PDF",t.pdfText],["Texte extrait",t.extractedText],["Texte du document",t.documentText],["Texte source",t.sourceDescriptorText],["Notes",t.notes],["Détails",t.details]
 ];
 const known=new Set(["description","technicalCues","technicalPoints","pointsTechniques","points_techniques","technical_points","technicalDetails","technical_details","technical","keyPoints","key_points","instructions","steps","etapes","objectives","applications","application","commonMistakes","tags","pdfExtractedText","pdfText","extractedText","documentText","sourceDescriptorText","notes","details"]);
 const extra=Object.entries(t||{}).filter(([k,v])=>{
  if(known.has(k)||/^(id|name|title|category|difficulty|chinese|pinyin|favorite|createdAt|updatedAt|media|blob|file|sourceUrl|source_url|url|titleReview|sourceDocument|sourcePage)/i.test(k))return false;
  return /(description|technical|point|consigne|instruction|step|etape|objectif|application|deroulement|correction|mistake|detail|content|texte|extract|note|comment|procedure|method|movement|grip|target|action)/i.test(k);
 }).map(([k,v])=>[k,evidenceValueText(v)]);
 const all=[...priority.map(([k,v])=>[k,evidenceValueText(v)]),...extra];
 const seen=new Set();
 return all.filter(([k,v])=>v&&!seen.has(k+"|"+v)&&(seen.add(k+"|"+v),true)).map(([k,v])=>k+" : "+v).join("\n").slice(0,40000);
}
async function reviewTechniqueTitle(t,key,signal){
 const context=techniqueContextText(t),evidence=techniqueEvidenceText(t);
 const pdfMedia=(t.media||[]).find(m=>(m.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(m.name||""));
 let uploaded=null;
 try{
  if(!evidence&&!pdfMedia?.blob)return {suggested_title:"",title_type:"unknown",confidence:"low",reason:"Aucune information écrite ni PDF exploitable."};
  async function askGemini(requestParts){
   let lastError;
   for(let attempt=0;attempt<4;attempt++){
    if(signal?.aborted)throw new DOMException("Analyse interrompue","AbortError");
    try{
     const response=await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/models/"+getGeminiModel()+":generateContent?key="+encodeURIComponent(key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:requestParts}],generationConfig:{responseMimeType:"application/json",temperature:0.1}}),signal});
     const body=await response.json();
     if(response.ok)return parseAIJson(aiText(body));
     const message=body.error?.message||"requête refusée";
     if(![429,500,502,503,504].includes(response.status))throw Error("Gemini HTTP "+response.status+" : "+message);
     lastError=Error("Gemini HTTP "+response.status+" : "+message);
    }catch(error){if(error?.name==="AbortError"||signal?.aborted)throw error;lastError=error;if(!/HTTP (429|500|502|503|504)/.test(String(error.message||"")))throw error;}
    if(attempt<3)await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,1200*Math.pow(2,attempt));if(signal){const abort=()=>{clearTimeout(timer);reject(new DOMException("Analyse interrompue","AbortError"));};if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});}});
   }
   throw lastError||Error("Échec temporaire de Gemini");
  }
  const getTitle=r=>cleanTechniqueTitle(r?.suggested_title||r?.suggestedTitle||r?.title||r?.name||"");
  const current=String(t.name||"").trim();
  const unusable=title=>!title||isLikelyEnglishTitle(title)||(isWeakSavedTitle(current)&&title.toLocaleLowerCase("fr-FR")===current.toLocaleLowerCase("fr-FR"));
  const textPrompt=TITLE_REVIEW_PROMPT+"\nFICHE À EXAMINER :\n"+context+"\nTOUTES LES INFORMATIONS TECHNIQUES RÉCUPÉRÉES :\n"+(evidence||"Aucun texte extrait.")+"\nConsigne : identifie le geste à partir de la description, des points techniques, des étapes, des objectifs et des consignes. Donne un titre français précis dès qu'une action est identifiable. Ne te limite pas au titre actuel et n'analyse jamais la vidéo.";
  let result;
  if(evidence)result=await askGemini([{text:textPrompt}]);
  let title=getTitle(result);
  if(unusable(title)&&pdfMedia?.blob){
   uploaded=await geminiUploadPdf(restoreFile(pdfMedia.blob),key,signal);
   const pdfPrompt="Tu es spécialiste des arts martiaux et rédacteur français. Lis attentivement le PDF joint et utilise aussi les informations déjà extraites de la fiche. Trouve le nom concret de l'exercice ou de la technique : action, saisie, cible, déplacement, contrôle ou enchaînement. Si un geste est identifiable, tu dois proposer un titre français descriptif de 3 à 8 mots. Exemple : « Projection sur saisie de coup de pied circulaire », « Clé de poignet sur saisie », « Dégagement sur saisie de poignet ». N'invente aucune précision. Réponds uniquement en JSON strict avec suggested_title, title_type, confidence, reason.\nTitre actuel : "+(current||"(vide)")+"\nInformations déjà récupérées :\n"+(evidence||"(aucune)")+"\nDescription de la fiche :\n"+context;
   const fromPdf=await askGemini([{text:pdfPrompt},{fileData:{mimeType:"application/pdf",fileUri:uploaded.uri}}]);
   const pdfTitle=getTitle(fromPdf);
   if(pdfTitle&&!isLikelyEnglishTitle(pdfTitle)){result=fromPdf;title=pdfTitle;}
  }
  if(unusable(title)&&evidence){
   const fallbackPrompt="À partir des informations ci-dessous, écris UN titre français simple et précis pour l'exercice. Repère les verbes d'action et transforme-les en intitulé. Même si le nom exact n'est pas écrit, formule une description fidèle du mouvement. N'écris jamais une réponse vide si une action est décrite. N'invente aucun détail. Réponds en JSON strict : suggested_title, title_type, confidence, reason.\n\n"+evidence+"\n\nContexte : "+context;
   const fallback=await askGemini([{text:fallbackPrompt}]);
   const fallbackTitle=getTitle(fallback);
   if(fallbackTitle&&!isLikelyEnglishTitle(fallbackTitle)){result=fallback;title=fallbackTitle;}
  }
  return {...(result||{}),suggested_title:title||""};
 }finally{await geminiDeletePdf(uploaded,key);}
}
const CATEGORY_REVIEW_PROMPT = "Tu es un expert en arts martiaux chinois et en pédagogie du kung-fu. Classe chaque fiche dans TOUTES les catégories pertinentes, sans te limiter à une catégorie principale. Catégories autorisées : " + CATEGORIES.map(c=>c[0]+" ("+c[1]+")").join("; ") + ". Une même fiche peut relever de plusieurs familles : une défense avec clé et projection peut relever de Combat, Clés articulaires, Projections et Applications martiales si chaque famille est réellement justifiée. N'ajoute pas une catégorie simplement parce qu'elle est proche : chaque catégorie doit être étayée par le contenu. Priorise la description, les étapes, les points techniques et les objectifs. Réponds uniquement en JSON strict avec les champs categories (tableau des noms exacts), confidence (high, medium ou low), reason. Tu peux aussi fournir category comme catégorie principale de compatibilité. Si aucune information exploitable n'existe, categories doit être un tableau vide.";
function categoryReviewFingerprint(t){return JSON.stringify([t.name,t.chinese,t.pinyin,t.description,t.steps,t.objectives,t.technicalCues,t.technicalPoints,t.pointsTechniques,t.instructions,t.commonMistakes,t.equipment,(t.tags||[]).join("|"),t.pdfExtractedText,t.sourceDescriptorText,t.sourceDocumentTitle,(t.media||[]).filter(m=>(m.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(m.name||"")).map(m=>m.name||"").join("|")]);}
function needsCategoryReview(t){return Number(t.categoryReviewVersion||0)<3||t.categoryReviewFingerprint!==categoryReviewFingerprint(t);}
async function classifyTechniqueCategory(t,key,signal){
 const context=techniqueContextText(t),evidence=techniqueEvidenceText(t),pdfMedia=(t.media||[]).find(m=>(m.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(m.name||""));
 let uploaded=null;
 try{
  const currentCategories=techniqueCategories(t);
  const comparisonInstruction="\nCLASSEMENT ACTUEL : "+(currentCategories.join(", ")||"Aucune catégorie")+". Compare explicitement le classement actuel au contenu réel. Retourne aussi misclassified (true/false), severity (high/medium/low) et reason (explication courte, fondée sur les éléments observés). Signale une erreur seulement si une catégorie est inadaptée ou s’il manque une catégorie essentielle ; une catégorie complémentaire facultative ne suffit pas. Les catégories proposées doivent être le classement final recommandé.\n";
  const parts=[{text:CATEGORY_REVIEW_PROMPT+comparisonInstruction+"\nFiche à classer :\n"+context+"\nInformations techniques :\n"+(evidence||"Aucune information textuelle extraite.")}];
  if(pdfMedia?.blob){uploaded=await geminiUploadPdf(restoreFile(pdfMedia.blob),key,signal);parts.push({fileData:{mimeType:"application/pdf",fileUri:uploaded.uri}});}
  else if(!evidence)return {categories:[],confidence:"low",reason:"Aucune description, étape, information technique ou PDF disponible.",skip:true};
  async function ask(partsToSend){
   let lastError;
   for(let attempt=0;attempt<4;attempt++){
    if(signal?.aborted)throw new DOMException("Analyse interrompue","AbortError");
    try{const response=await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/models/"+getGeminiModel()+":generateContent?key="+encodeURIComponent(key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:partsToSend}],generationConfig:{responseMimeType:"application/json",temperature:0.1}}),signal});const body=await response.json();if(!response.ok){const error=Error("Gemini HTTP "+response.status+" : "+(body.error?.message||"requête refusée"));if(![429,500,502,503,504].includes(response.status))throw error;lastError=error;}else return parseAIJson(aiText(body));}
    catch(error){if(error?.name==="AbortError"||signal?.aborted)throw error;lastError=error;if(!/HTTP (429|500|502|503|504)/.test(String(error.message||"")))throw error;}
    if(attempt<3)await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,1000*Math.pow(2,attempt));if(signal){const abort=()=>{clearTimeout(timer);reject(new DOMException("Analyse interrompue","AbortError"));};if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});}});
   }throw lastError||Error("Échec temporaire de Gemini");
  }
  let result=await ask(parts);
  const readCategories=value=>{const raw=Array.isArray(value)?value:(typeof value==="string"?value.split(/[,;|]/):[]);return [...new Set(raw.map(x=>String(x||"").trim()).filter(x=>CATEGORIES.some(c=>c[0]===x)))];};
  let categories=readCategories(result?.categories||result?.suggested_categories||result?.suggestedCategories||result?.category||result?.categorie);
  if(!categories.length&&evidence){const firstResult=result||{};const retryPrompt=CATEGORY_REVIEW_PROMPT+comparisonInstruction+"\nLe premier essai n’a pas fourni de catégories valides. Reprends l’analyse complète. Retourne impérativement categories (tableau), confidence, misclassified (booléen), severity (high/medium/low) et reason.\n\n"+context+"\n"+evidence;const retryResult=await ask([{text:retryPrompt}]);result={...firstResult,...retryResult};categories=readCategories(retryResult?.categories||retryResult?.suggested_categories||retryResult?.suggestedCategories||retryResult?.category||retryResult?.categorie);}
  const flag=value=>value===true||String(value??"").trim().toLowerCase()==="true"||String(value??"").trim()==="1";
  result.misclassified=flag(result?.misclassified)||flag(result?.is_misclassified)||flag(result?.isMisclassified);
  result.severity=["high","medium","low"].includes(String(result?.severity||"").toLowerCase())?String(result.severity).toLowerCase():"medium";
  return {...result,categories,category:categories[0]||""};
 }finally{await geminiDeletePdf(uploaded,key);}
}
async function autoEnrichImportedTechnique(t,options={}){
 const key=options.key||localStorage.getItem("wukong-gemini-api-key")||"";
 if(!key)return {title:"pending",category:"pending",errors:[],quotaLimited:false,message:"Clé Gemini absente"};
 const errors=[];let titleStatus="pending",categoryStatus="pending";
 const quotaError=error=>/429|quota|resource.?exhausted|rate.?limit|too many requests/i.test(String(error?.message||error||""));
 if(typeof options.onProgress==="function")options.onProgress("Titre · "+(t.name||"Fiche sans titre"));
 try{
  const result=await reviewTechniqueTitle(t,key);
  const suggested=cleanTechniqueTitle(result?.suggested_title||result?.suggestedTitle||result?.title||"");
  const confidence=String(result?.confidence||"low").toLowerCase();
  if(suggested&&!isLikelyEnglishTitle(suggested)&&["high","medium"].includes(confidence)){
   if(isWeakSavedTitle(t.name)||isLikelyEnglishTitle(t.name)||!t.name)t.name=suggested;
   markTitleReviewed(t);titleStatus="done";
  }else if(t.name&&!isWeakSavedTitle(t.name)&&!isLikelyEnglishTitle(t.name)){
   markTitleReviewed(t);titleStatus="kept";
  }
  await saveTech(t);
 }catch(error){errors.push({stage:"titre",message:String(error?.message||error)});}
 const quotaReached=errors.some(e=>quotaError(e.message));
 if(!quotaReached){
  if(typeof options.onProgress==="function")options.onProgress("Catégories · "+(t.name||"Fiche sans titre"));
  try{
   const result=await classifyTechniqueCategory(t,key);
   const proposed=Array.isArray(result?.categories)?result.categories.filter(x=>CATEGORIES.some(c=>c[0]===x)):[];
   const confidence=String(result?.confidence||"low").toLowerCase();
   if(proposed.length&&["high","medium"].includes(confidence)){
    const merged=[...new Set([...techniqueCategories(t),...proposed])];
    t.categories=merged;t.category=merged[0]||t.category||"À déterminer";
    t.categoryReviewFingerprint=categoryReviewFingerprint(t);t.categoryReviewVersion=3;
    categoryStatus="done";
   }else if(techniqueCategories(t).length){
    t.categoryReviewFingerprint=categoryReviewFingerprint(t);t.categoryReviewVersion=3;
    categoryStatus="kept";
   }
   if(titleStatus==="done"||titleStatus==="kept")markTitleReviewed(t);
   await saveTech(t);
  }catch(error){errors.push({stage:"catégorie",message:String(error?.message||error)});}
 }
 return {title:titleStatus,category:categoryStatus,errors,quotaLimited:quotaReached||errors.some(e=>quotaError(e.message))};
}
function showRepairProgress(el,label,current=0,total=0){
 if(!el)return;
 const pct=total?Math.min(100,Math.round(current/total*100)):8;
 el.innerHTML='<div class="repair-progress-head"><span class="repair-spinner" aria-hidden="true"></span><strong>'+escapeHTML(label)+'</strong></div><div class="repair-progress-track"><span style="width:'+pct+'%"></span></div><div class="repair-progress-count">'+(total?current+' / '+total+' fiche(s) · '+pct+' %':'Préparation de l’analyse…')+'</div>';
 el.classList.add("is-running");
}

async function scanLibraryQuality(){
 const btn=$("#scanQualityBtn"),out=$("#qualityList"),progress=$("#qualityProgress");btn.disabled=true;out.innerHTML="";showRepairProgress(progress,"Lecture des fiches locales…");
 try{
  const items=await allTech(),issues=[];
  for(let i=0;i<items.length;i++){
   const t=items[i],missing=[];
   if(isWeakSavedTitle(t.name))missing.push("Titre à vérifier");
   if(!techniqueCategories(t).length)missing.push("Catégorie indéterminée");
   if(!String(t.description||"").trim())missing.push("Description absente");
   if(!String(t.steps||"").trim())missing.push("Étapes techniques absentes");
   if(missing.length)issues.push({id:t.id,name:String(t.name||"Fiche sans titre"),missing,category:String(t.category||"À déterminer")});
   if(i%10===0||i===items.length-1)showRepairProgress(progress,"Contrôle local des fiches",i+1,items.length);
  }
  out.innerHTML=issues.length?issues.map(x=>'<article class="title-repair-row quality-issue-row"><div class="title-repair-fields"><b>'+escapeHTML(x.name)+'</b><small>'+escapeHTML(x.category)+' · '+escapeHTML(x.missing.join(" · "))+'</small><button type="button" class="secondary-btn quality-edit-btn" data-quality-edit="'+escapeHTML(x.id)+'">Ouvrir et corriger cette fiche</button><button type="button" class="text-btn" data-quality-enhance="'+escapeHTML(x.id)+'">Proposer une correction IA</button></div></article>').join(""):'<div class="empty">Aucune anomalie détectée sur les champs contrôlés.</div>';
  progress.classList.remove("is-running");progress.textContent="Contrôle terminé : "+items.length+" fiche(s) examinée(s), "+issues.length+" fiche(s) à corriger. Appuie sur une fiche pour modifier directement ses informations.";
 }catch(e){progress.classList.remove("is-running");progress.textContent="Erreur pendant le contrôle : "+e.message;}finally{btn.disabled=false;}
}

const REPAIR_STATE_PREFIX="wukong-repair-job-v10-";
const TITLE_REVIEW_STATE_PREFIX="wukong-repair-job-v12-";
const TITLE_REVIEW_VERSION=11;
function repairStateKey(kind){return (kind==="titles"?TITLE_REVIEW_STATE_PREFIX:REPAIR_STATE_PREFIX)+kind;}
function titleReviewFingerprint(t){return JSON.stringify([t.name,t.category,t.chinese,t.pinyin,t.description,t.steps,t.objectives,t.technicalCues,t.technicalPoints,t.pointsTechniques,t.technical_details,t.technicalDetails,t.instructions,t.etapes,t.commonMistakes,t.equipment,(t.tags||[]).join("|"),t.pdfExtractedText,t.sourceDescriptorText,t.sourceDocumentTitle,t.extractedText,t.pdfText,t.documentText,(t.media||[]).map(m=>(m.name||"")+"|"+(m.type||"")).join("|")]);}
function needsTitleReview(t){const fingerprint=titleReviewFingerprint(t);if(t.titleReviewIgnoredFingerprint===fingerprint)return false;if(t.titleReviewFingerprint!==fingerprint)return true;const version=Number(t.titleReviewVersion||0);if(!version)return true;if(version<TITLE_REVIEW_VERSION)return isWeakSavedTitle(t.name);return false;}
function markTitleReviewed(t){t.titleReviewVersion=TITLE_REVIEW_VERSION;t.titleReviewFingerprint=titleReviewFingerprint(t);t.titleReviewedAt=Date.now();}
function isLikelyEnglishTitle(value){const words=String(value||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").match(/[a-z0-9]+/g)||[];if(!words.length)return false;const signals=new Set(["kick","kicks","punch","punches","throw","throws","takedown","claw","claws","palm","palms","fist","fists","boxing","kickboxing","wrestling","martial","arts","combat","offensive","defensive","counterattack","sword","staff","saber","sabre","spear","knife","knives","sweep","sweeps","stance","drill","workout","warmup","footwork","grappling","striking","sparring","lock","locks","hold","holds","guard","mount","escape","escapes","block","blocking","strike","strikes","grip","grips","joint","armbar","roundhouse","hook","jab","uppercut","elbow","knee","heel","fist","wrist","shoulder","hip","ankle","defense","defence","attack","attacks","counter","counters","movement","movements","posture","position","positions","technique","techniques","exercise","exercises","training","partner","beginner","intermediate","advanced","basic","basics","front","rear","side","back","reverse","spinning","jumping","straight","double","single","inside","outside","upper","lower","body","hand","hands","arm","arms","leg","legs","step","steps","form","forms","the","and","with","from","for","of","into","over","under","against","how","to"]);const hits=words.filter(w=>signals.has(w));const joined=words.join(" ");const phrases=/\b(front|roundhouse|side|back|hook|straight|spinning|jumping|reverse)\s+(kick|punch)\b|\b(wrist|arm|leg|shoulder|joint)\s+(lock|bar|hold)\b|\b(single|double)\s+leg\b|\b(warm\s?up|guard\s+pass|mount\s+escape|foot\s+work)\b/;return phrases.test(joined)||hits.some(w=>["kick","punch","throw","takedown","sweep","stance","drill","workout","footwork","grappling","striking","sparring","armbar","roundhouse","jab","uppercut","elbow","knee","defense","defence","attack","technique","techniques","exercise","exercises","training","beginner","intermediate","advanced","basics","blocking","counter"].includes(w))||hits.length>=2;}
const repairRuntime={titles:false,categories:false};
const repairControllers={titles:null,categories:null};
function getRepairState(kind){try{return JSON.parse(localStorage.getItem(repairStateKey(kind))||"null");}catch{return null;}}
function putRepairState(kind,state){localStorage.setItem(repairStateKey(kind),JSON.stringify(state));}
function repairElements(kind){return kind==="titles"?{progress:$("#titleRepairProgress"),list:$("#titleRepairList"),apply:$("#applyTitlesBtn"),start:$("#scanTitlesBtn"),pause:$("#pauseTitlesBtn"),stop:$("#stopTitlesBtn"),reset:$("#resetTitlesBtn")}:{progress:$("#categoryRepairProgress"),list:$("#categoryRepairList"),apply:$("#applyCategoriesBtn"),start:$("#scanCategoriesBtn"),pause:$("#pauseCategoriesBtn"),stop:$("#stopCategoriesBtn"),reset:$("#resetCategoriesBtn")};}
function renderRepairJob(kind,state){
 const el=repairElements(kind),candidates=state?.candidates||[];
 if(kind==="titles")window.__wukongTitleCandidates=candidates;else window.__wukongCategoryCandidates=candidates;
 el.list.innerHTML=candidates.length?candidates.map((c,i)=>{
  const ignored=!!c.ignored,applied=!!c.applied;
  if(kind==="titles")return '<article class="title-repair-row '+(ignored||applied?'repair-row-muted':'')+'"><label class="title-repair-check"><input type="checkbox" data-title-check="'+i+'" '+(c.selected&&!ignored&&!applied?"checked":"")+' '+(ignored||applied||!cleanTechniqueTitle(c.suggested)||isLikelyEnglishTitle(c.suggested)?"disabled":"")+'><span>Valider</span></label><div class="title-repair-fields"><small>Actuel : '+escapeHTML(c.current||"vide")+'</small><input data-title-value="'+i+'" value="'+escapeHTML(c.suggested||"")+'" placeholder="Titre français proposé" '+(ignored||applied?'disabled':"")+'><small>'+(c.suggested?"Proposition automatique · "+escapeHTML(c.confidence||"confiance à vérifier"):"À compléter : aucune proposition suffisamment fiable.")+'</small>'+(c.reason?'<small>'+escapeHTML(c.reason)+'</small>':"")+'<small class="repair-decision">'+(applied?"Validé":ignored?"Ignoré":"À examiner")+'</small>'+(ignored||applied?'':'<button type="button" class="text-btn" data-title-open="'+escapeHTML(c.id)+'">Voir la technique</button><button type="button" class="text-btn" data-repair-ignore="titles" data-repair-index="'+i+'">Ignorer</button>')+'</div></article>';
  const proposed=Array.isArray(c.categories)?c.categories:(c.category?[c.category]:[]);
  const proposedChips=proposed.length?proposed.map(x=>`<span class="category-chip">${escapeHTML(x)}</span>`).join(""):`<span class="category-chip category-chip-empty">Aucune catégorie proposée</span>`;
  const categoryChoices=CATEGORIES.map(x=>`<label class="category-choice"><input type="checkbox" data-category-value="${i}" value="${escapeHTML(x[0])}" ${proposed.includes(x[0])?"checked":""} ${ignored||applied?"disabled":""}><span>${escapeHTML(x[0])}</span></label>`).join("");
  return `<article class="title-repair-row ${ignored||applied?"repair-row-muted":""}"><label class="title-repair-check"><input type="checkbox" data-category-check="${i}" ${c.selected&&!ignored&&!applied?"checked":""} ${!proposed.length||ignored||applied?"disabled":""}><span>Classer</span></label><div class="title-repair-fields"><b>${escapeHTML(c.name||"Fiche sans titre")}</b><small>Actuellement : ${escapeHTML((c.currentCategories||[c.current||"À déterminer"]).join(" · "))}</small><div class="category-chip-list">${proposedChips}</div><button type="button" class="category-edit-toggle" data-category-toggle="${i}" aria-expanded="false">Modifier les catégories <span>${proposed.length} sélectionnée(s)</span></button><div class="category-review-options" data-category-options="${i}" hidden>${categoryChoices}</div><small class="category-audit-flag">${c.misclassified?"Classement signalé comme incohérent par l’IA":"Catégories différentes de la proposition actuelle"} · priorité ${escapeHTML(c.severity||"à vérifier")}</small><small>Confiance : ${escapeHTML(c.confidence||"—")}</small><small>${escapeHTML(c.reason||"")}</small><small class="repair-decision">${applied?"Classement appliqué":ignored?"Ignorée":"À examiner"}</small>${ignored||applied?"":`<button type="button" class="text-btn" data-category-open="${escapeHTML(c.id)}">Voir la technique</button><button type="button" class="text-btn" data-repair-ignore="categories" data-repair-index="${i}">Ignorer cette proposition</button>`}</div></article>`;
 }).join(""):'<div class="empty">'+(state?.doneIds?.length?"Aucun titre ne reste à corriger dans cette vérification.":"Aucun résultat pour le moment. Lance une vérification pour commencer.")+'</div>';
 const remaining=(state?.pendingIds||[]).length,done=(state?.doneIds||[]).length,errors=(state?.errors||[]).length,ignored=candidates.filter(c=>c.ignored).length,applied=(Number(state?.appliedCount)||0)+candidates.filter(c=>c.applied).length;
 if(state)el.progress.textContent=(state.running?"Analyse en cours":state.paused?"En pause":state.stopped?"Arrêtée":"Vérification en attente ou terminée")+" · "+done+" traitée(s) · "+remaining+" restante(s) · "+candidates.length+" résultat(s) · "+ignored+" ignorée(s) · "+applied+" appliquée(s) · "+errors+" erreur(s).";
 el.apply.disabled=!candidates.some(c=>c.selected&&!c.ignored&&!c.applied&&(kind==="titles"?!!cleanTechniqueTitle(c.suggested)&&!isLikelyEnglishTitle(c.suggested):Array.isArray(c.categories)&&c.categories.length>0));
 el.pause.disabled=!state?.running;el.pause.textContent=state?.pauseRequested?"Pause demandée…":"Pause";el.stop.disabled=!state?.running;el.start.disabled=!!state?.running;el.start.textContent=remaining?"Reprendre / continuer":(kind==="titles"?"Analyser les nouvelles fiches":"Analyser à nouveau");
}
async function runRepairJob(kind){
 if(repairRuntime[kind])return;const key=localStorage.getItem("wukong-gemini-api-key")||"",el=repairElements(kind);
 if(!key){el.progress.textContent="Aucune clé Gemini enregistrée sur cet appareil. Ouvre Configuration IA pour l'enregistrer.";return;}
 repairRuntime[kind]=true;
 try{
  let state=getRepairState(kind),all=await allTech();
  if(!state)state={kind,pendingIds:[],doneIds:[],candidates:[],errors:[],skipped:[],running:false,paused:false,stopped:false,createdAt:Date.now(),cycle:1};
  if(!state.pendingIds?.length){
   const eligible=kind==="titles"?all.filter(needsTitleReview):all.filter(needsCategoryReview);
   state.pendingIds=eligible.map(t=>t.id);state.doneIds=[];state.errors=[];state.skipped=[];state.cycle=(Number(state.cycle)||0)+1;
   if(kind==="titles"){
    const currentById=new Map(all.map(t=>[String(t.id),t]));
    const seen=new Set();
    state.candidates=(state.candidates||[]).filter(c=>{
     const t=currentById.get(String(c.id));if(!t||c.applied||c.ignored||c.fingerprint!==titleReviewFingerprint(t)||seen.has(String(c.id)))return false;
     seen.add(String(c.id));return true;
    });
   }
   putRepairState(kind,state);
  }
  if(!state.pendingIds.length){state.running=false;state.paused=false;state.stopped=false;putRepairState(kind,state);renderRepairJob(kind,state);el.progress.textContent=kind==="titles"?"Tout est à jour : aucune nouvelle fiche à examiner. Les titres déjà validés ou ignorés ne seront pas reproposés.":"Aucune fiche à analyser dans cette file.";return;}
  state.running=true;state.paused=false;state.stopped=false;state.pauseRequested=false;putRepairState(kind,state);renderRepairJob(kind,state);
  const byId=new Map(all.map(t=>[String(t.id),t])),queue=[...state.pendingIds];
  for(let n=0;n<queue.length;n++){
   if(state.pauseRequested||state.stopped)break;
   const id=queue[n],t=byId.get(String(id));
   if(!t){state.pendingIds=state.pendingIds.filter(x=>String(x)!==String(id));state.doneIds.push(id);putRepairState(kind,state);continue;}
   showRepairProgress(el.progress,(kind==="titles"?"Titre · ":"Catégorie · ")+String(t.name||"Fiche sans titre").slice(0,55),state.doneIds.length,state.doneIds.length+state.pendingIds.length);
   const controller=new AbortController();repairControllers[kind]=controller;let interrupted=false;
   try{
    const result=kind==="titles"?await reviewTechniqueTitle(t,key,controller.signal):await classifyTechniqueCategory(t,key,controller.signal);
    state.errors=(state.errors||[]).filter(error=>String(error.id)!==String(id));
    if(result?.skip)state.skipped.push({id,name:String(t.name||"Fiche"),reason:String(result.reason||"Source insuffisante")});
    else if(kind==="titles"){
     let suggested=cleanTechniqueTitle(result?.suggested_title||""),confidence=String(result?.confidence||"low").toLowerCase(),current=String(t.name||""),reason=String(result?.reason||"");
     if(suggested&&isLikelyEnglishTitle(suggested)){suggested="";confidence="low";reason="Traduction française à compléter.";}
     if(suggested){markTitleReviewed(t);}else{t.titleReviewVersion=Math.max(0,TITLE_REVIEW_VERSION-1);t.titleReviewFingerprint="";}await saveTech(t);
     if(suggested&&suggested.trim().toLocaleLowerCase("fr-FR")===current.trim().toLocaleLowerCase("fr-FR")){state.candidates=state.candidates.filter(c=>String(c.id)!==String(t.id));}
     else{
      state.candidates=state.candidates.filter(c=>String(c.id)!==String(t.id));
      state.candidates.push({id:t.id,current,suggested,source:result.title_type==="official"?"Nom officiel":result.title_type==="descriptive"?"Titre précisé":result.title_type==="unchanged"?"Titre vérifié":"À compléter",confidence,reason:reason.slice(0,180),fingerprint:titleReviewFingerprint(t),selected:!!suggested&&confidence!=="low",ignored:false,applied:false});
     }
    }else{
     const categories=Array.isArray(result?.categories)?result.categories.filter(x=>CATEGORIES.some(c=>c[0]===x)):[],confidence=String(result?.confidence||"low").toLowerCase(),currentCategories=techniqueCategories(t);
     t.categoryReviewFingerprint=categoryReviewFingerprint(t);t.categoryReviewVersion=3;await saveTech(t);
     state.candidates=state.candidates.filter(c=>String(c.id)!==String(t.id));
     const differs=categories.length&&JSON.stringify([...categories].sort())!==JSON.stringify([...currentCategories].sort());const misclassified=result?.misclassified===true||result?.is_misclassified===true||result?.isMisclassified===true;if(categories.length&&(differs||misclassified))state.candidates.push({id:t.id,name:String(t.name||"Fiche sans titre"),current:String(t.category||"À déterminer"),currentCategories,categories,confidence,severity:String(result?.severity||"medium").toLowerCase(),misclassified,reason:String(result?.reason||"Le classement mérite une comparaison manuelle.").slice(0,360),selected:confidence==="high"&&misclassified,ignored:false,applied:false});
    }
   }catch(e){if(e?.name==="AbortError"||controller.signal.aborted){interrupted=true;if(!state.pendingIds.some(x=>String(x)===String(id)))state.pendingIds.unshift(id);}else{state.errors.push({id,name:String(t.name||"Fiche"),reason:String(e.message||e)});}}
   finally{if(repairControllers[kind]===controller)repairControllers[kind]=null;}
   if(!interrupted){state.doneIds.push(id);state.pendingIds=state.pendingIds.filter(x=>String(x)!==String(id));if(state.errors.some(x=>String(x.id)===String(id)))state.pendingIds.push(id);}
   putRepairState(kind,state);renderRepairJob(kind,state);if(interrupted)break;
  }
  state.running=false;if(state.pauseRequested){state.paused=true;state.stopped=false;}else if(state.stopped)state.paused=false;else if(state.pendingIds.length)state.stopped=true;
  putRepairState(kind,state);renderRepairJob(kind,state);
  if(state.paused)el.progress.textContent+=" · En pause : tu peux reprendre plus tard.";else if(state.stopped)el.progress.textContent+=" · Arrêt effectué : les résultats sont conservés.";else el.progress.textContent+=" · Analyse terminée.";
 }catch(e){const state=getRepairState(kind)||{kind,pendingIds:[],doneIds:[],candidates:[]};state.running=false;state.errors=[...(state.errors||[]),{reason:String(e.message||e)}];putRepairState(kind,state);renderRepairJob(kind,state);el.progress.textContent="Erreur : "+e.message;}
 finally{repairRuntime[kind]=false;renderRepairJob(kind,getRepairState(kind));}
}
function requestRepairPause(kind){const state=getRepairState(kind);if(!state?.running)return;state.pauseRequested=true;putRepairState(kind,state);repairControllers[kind]?.abort();const el=repairElements(kind);el.pause.disabled=true;el.pause.textContent="Mise en pause…";el.progress.textContent="Pause immédiate : la requête en cours est interrompue et la fiche reste en attente pour la reprise.";}
function requestRepairStop(kind){const state=getRepairState(kind);if(!state?.running)return;state.stopped=true;state.pauseRequested=false;putRepairState(kind,state);repairControllers[kind]?.abort();repairElements(kind).progress.textContent="Arrêt immédiat : la requête en cours est interrompue, les résultats déjà obtenus sont conservés.";}
async function resetRepairJob(kind){
 const el=repairElements(kind);
 if(repairRuntime[kind]){
  el.progress.textContent="Impossible de réinitialiser pendant une analyse. Mets d’abord l’analyse en pause ou arrête-la.";
  return;
 }
 if(kind==="categories"){
  if(!confirm("Réinitialiser le classement automatique des catégories ? Toutes les fiches seront proposées à une nouvelle analyse. Les fiches, médias et catégories actuelles seront conservés."))return;
  el.reset.disabled=true;
  el.progress.textContent="Réinitialisation du classement en cours…";
  try{
   const all=await allTech();
   let resetCount=0;
   for(const t of all){
    delete t.categoryReviewFingerprint;
    delete t.categoryReviewVersion;
    delete t.categoryReviewIgnoredFingerprint;
    await saveTech(t);
    resetCount++;
   }
   const freshState={kind:"categories",pendingIds:[],doneIds:[],candidates:[],errors:[],skipped:[],running:false,paused:false,stopped:false,pauseRequested:false,createdAt:Date.now(),cycle:0};
   putRepairState(kind,freshState);
   renderRepairJob(kind,freshState);
   el.progress.textContent=resetCount+" fiche(s) réinitialisée(s). Appuie sur « Analyser à nouveau » pour relancer le classement complet.";
   el.start.disabled=false;
   el.start.textContent="Analyser à nouveau";
   el.apply.disabled=true;
   toast("Classement réinitialisé : "+resetCount+" fiche(s) prêtes à être réanalysées.");
  }catch(error){
   el.progress.textContent="Échec de la réinitialisation : "+String(error?.message||error)+". Aucune fiche n’a été supprimée ; réessaie.";
   toast("La réinitialisation du classement a échoué.");
  }finally{
   el.reset.disabled=false;
  }
  return;
 }
 const state=getRepairState(kind);
 if(!confirm("Réinitialiser la liste de vérification des titres ? Les titres déjà validés ou ignorés resteront mémorisés."))return;
 if(kind==="titles"&&state?.candidates?.length){
  const all=await allTech();
  for(const c of state.candidates){if(c.applied||c.ignored)continue;const t=all.find(x=>String(x.id)===String(c.id));if(t){t.titleReviewVersion=0;t.titleReviewFingerprint="";await saveTech(t);}}
 }
 localStorage.removeItem(repairStateKey(kind));
 el.list.innerHTML="";
 el.progress.textContent="Liste réinitialisée. Les fiches déjà validées ou ignorées restent exclues.";
 el.apply.disabled=true;
 el.start.disabled=false;
 el.start.textContent="Analyser les nouvelles fiches";
}
function persistRepairEdit(kind,e){
 const state=getRepairState(kind);if(!state)return;const target=e.target;
 const check=target.matches(kind==="titles"?"[data-title-check]":"[data-category-check]");
 const value=target.matches(kind==="titles"?"[data-title-value]":"[data-category-value]");
 if(!check&&!value)return;
 const index=Number(target.getAttribute(kind==="titles"?(check?"data-title-check":"data-title-value"):(check?"data-category-check":"data-category-value")));
 const c=state.candidates?.[index];if(!c)return;
 if(check)c.selected=target.checked;else if(kind==="titles"){c.suggested=target.value;const box=$("#titleRepairList").querySelector('[data-title-check="'+index+'"]');if(box)box.disabled=!cleanTechniqueTitle(target.value)||isLikelyEnglishTitle(target.value)||c.ignored||c.applied;if(!cleanTechniqueTitle(target.value)||isLikelyEnglishTitle(target.value))c.selected=false;}else{c.categories=[...new Set([...$("#categoryRepairList").querySelectorAll('[data-category-value="'+index+'"]:checked')].map(x=>x.value))];const box=$("#categoryRepairList").querySelector('[data-category-check="'+index+'"]');if(box)box.disabled=!c.categories.length||c.ignored||c.applied;if(!c.categories.length)c.selected=false;}
 putRepairState(kind,state);
 const canApply=(state.candidates||[]).some(x=>x.selected&&!x.ignored&&!x.applied&&(kind==="titles"?!!cleanTechniqueTitle(x.suggested)&&!isLikelyEnglishTitle(x.suggested):Array.isArray(x.categories)&&x.categories.length>0));
 repairElements(kind).apply.disabled=!canApply;
}
async function ignoreRepairCandidate(kind,index){
 const state=getRepairState(kind);if(!state?.candidates?.[index])return;
 const candidate=state.candidates[index];
 if(kind==="titles"){
  const t=(await allTech()).find(x=>String(x.id)===String(candidate.id));
  if(t){markTitleReviewed(t);t.titleReviewIgnoredFingerprint=titleReviewFingerprint(t);await saveTech(t);}
 }
 state.candidates.splice(index,1);putRepairState(kind,state);renderRepairJob(kind,state);
}
function selectAllTitleCandidates(select=true){
 const state=getRepairState("titles");if(!state){toast("Aucune liste de titres à sélectionner. Lance d’abord une vérification.");return;}
 let count=0;for(const c of state.candidates||[]){const valid=!!cleanTechniqueTitle(c.suggested)&&!isLikelyEnglishTitle(c.suggested);if(!c.ignored&&!c.applied&&valid){c.selected=select;count++;}else if(!valid)c.selected=false;}
 putRepairState("titles",state);renderRepairJob("titles",state);toast(select?(count+" titre(s) français prêt(s) à valider. Les fiches sans proposition sont ignorées."):(count+" titre(s) désélectionné(s)."));
}
function selectAllCategoryCandidates(select=true){
 const state=getRepairState("categories");if(!state){toast("Aucune liste de catégories à sélectionner. Lance d’abord une vérification.");return;}
 let count=0;for(const c of state.candidates||[]){const valid=Array.isArray(c.categories)&&c.categories.some(x=>CATEGORIES.some(cat=>cat[0]===x));if(!c.ignored&&!c.applied&&valid){c.selected=select;count++;}else if(!valid)c.selected=false;}
 putRepairState("categories",state);renderRepairJob("categories",state);toast(select?(count+" classement(s) prêt(s) à valider."):(count+" classement(s) désélectionné(s)."));
}
async function migrateTitleReviewState(){
 const all=await allTech(),byId=new Map(all.map(t=>[String(t.id),t])),state=getRepairState("titles");
 for(const t of all){
  if(Number(t.titleReviewVersion||0)>=7&&t.titleReviewedAt&&!t.titleReviewFingerprint){t.titleReviewVersion=TITLE_REVIEW_VERSION;t.titleReviewFingerprint=titleReviewFingerprint(t);await saveTech(t);}
 }
 if(!state)return;
 const kept=[],seen=new Set();
 for(const c of state.candidates||[]){
  const t=byId.get(String(c.id));if(!t||seen.has(String(c.id)))continue;seen.add(String(c.id));
  if(c.ignored){markTitleReviewed(t);t.titleReviewIgnoredFingerprint=titleReviewFingerprint(t);await saveTech(t);continue;}
  if(c.applied){markTitleReviewed(t);await saveTech(t);continue;}
  if(c.fingerprint&&c.fingerprint!==titleReviewFingerprint(t))continue;
  if(Number(t.titleReviewVersion||0)<TITLE_REVIEW_VERSION||t.titleReviewFingerprint!==titleReviewFingerprint(t))markTitleReviewed(t);c.fingerprint=titleReviewFingerprint(t);kept.push(c);if(Number(t.titleReviewVersion||0)===TITLE_REVIEW_VERSION)await saveTech(t);
 }
 state.candidates=kept;
 state.pendingIds=(state.pendingIds||[]).filter(id=>{const t=byId.get(String(id));return !!t&&needsTitleReview(t)&&!kept.some(c=>String(c.id)===String(id));});
 putRepairState("titles",state);
}
async function pruneReviewedTitleCandidates(){
 const state=getRepairState("titles");if(!state?.candidates?.length)return;
 const all=await allTech(),byId=new Map(all.map(t=>[String(t.id),t])),seen=new Set();
 state.candidates=state.candidates.filter(c=>{
  const t=byId.get(String(c.id));if(!t||c.applied||c.ignored||seen.has(String(c.id)))return false;
  if(c.fingerprint&&c.fingerprint!==titleReviewFingerprint(t))return false;
  seen.add(String(c.id));return true;
 });
 putRepairState("titles",state);renderRepairJob("titles",state);
}
async function scanExistingCategories(){return runRepairJob("categories");}
async function scanExistingTitles(){return runRepairJob("titles");}
async function applyExistingTitleRepairs(){
 const state=getRepairState("titles");if(!state)return;
 const candidates=state.candidates||[],chosen=candidates.filter((c,i)=>!c.ignored&&!c.applied&&$("#titleRepairList").querySelector('[data-title-check="'+i+'"]')?.checked),updates=chosen.map(c=>({id:c.id,name:cleanTechniqueTitle($("#titleRepairList").querySelector('[data-title-value="'+candidates.indexOf(c)+'"]')?.value)})).filter(x=>x.name);
 if(!updates.length){toast("Aucune correction valide sélectionnée");return;}
 if(updates.some(u=>isLikelyEnglishTitle(u.name))){toast("Correction refusée : les titres doivent être rédigés en français.");return;}
 if(!confirm("Valider "+updates.length+" titre(s) français ?"))return;
 const all=await allTech();let done=0;
 for(const u of updates){const t=all.find(x=>String(x.id)===String(u.id));if(!t)continue;t.name=u.name;t.titleReviewIgnoredFingerprint="";markTitleReviewed(t);t.updatedAt=Date.now();await saveTech(t);done++;}
 const changedIds=new Set(updates.map(u=>String(u.id)));state.candidates=candidates.filter(c=>!changedIds.has(String(c.id)));state.doneIds=[...new Set([...(state.doneIds||[]),...updates.map(u=>u.id)])];state.appliedCount=(Number(state.appliedCount)||0)+done;putRepairState("titles",state);renderRepairJob("titles",state);toast(done+" titre(s) validé(s), mémorisés et retirés de la liste");await renderHome();if(currentView==="library")await renderLibrary();
}
async function applyExistingCategoryRepairs(){
 const state=getRepairState("categories");
 if(!state)return;
 const candidates=state.candidates||[];
 const chosen=candidates.filter((c,i)=>!c.ignored&&!c.applied&&$("#categoryRepairList").querySelector('[data-category-check="'+i+'"]')?.checked);
 const updates=chosen.map(c=>({id:c.id,categories:[...new Set([...$("#categoryRepairList").querySelectorAll('[data-category-value="'+candidates.indexOf(c)+'"]:checked')].map(x=>x.value))]})).filter(x=>x.categories.length&&x.categories.every(category=>CATEGORIES.some(c=>c[0]===category)));
 if(!updates.length){toast("Aucun classement valide sélectionné");return;}
 if(!confirm("Valider le classement de "+updates.length+" exercice(s) ? Les exercices validés seront retirés de cette liste."))return;
 const all=await allTech();
 let done=0;
 const validatedIds=new Set();
 for(const u of updates){
  const t=all.find(x=>String(x.id)===String(u.id));
  if(!t)continue;
  t.categories=u.categories;
  t.category=u.categories[0]||"";
  t.categoryReviewFingerprint=categoryReviewFingerprint(t);
  t.categoryReviewVersion=3;
  t.updatedAt=Date.now();
  await saveTech(t);
  validatedIds.add(String(u.id));
  done++;
 }
 state.candidates=candidates.filter(c=>!validatedIds.has(String(c.id)));
 state.doneIds=[...new Set([...(state.doneIds||[]),...updates.filter(u=>validatedIds.has(String(u.id))).map(u=>u.id)])];
 state.appliedCount=(Number(state.appliedCount)||0)+done;
 putRepairState("categories",state);
 renderRepairJob("categories",state);
 toast(done+" exercice(s) classé(s), retiré(s) de la liste et mémorisé(s).");
 await renderHome();
 if(currentView==="library")await renderLibrary();
}
async function blobsHaveSameContent(a,b){if(!a||!b||Number(a.size)!==Number(b.size)||typeof a.slice!=="function"||typeof b.slice!=="function")return false;const size=1024*1024;try{for(let offset=0;offset<a.size;offset+=size){const [left,right]=await Promise.all([a.slice(offset,Math.min(offset+size,a.size)).arrayBuffer(),b.slice(offset,Math.min(offset+size,b.size)).arrayBuffer()]);const x=new Uint8Array(left),y=new Uint8Array(right);if(x.length!==y.length)return false;for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;}return true;}catch(error){console.warn("Comparaison PDF impossible",error);return false;}}
async function findExistingPdfByContent(items,file){if(!file||!Number(file.size))return null;for(const technique of items){for(const media of technique.media||[]){const isPdf=(media.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(media.name||"");if(!isPdf||!media.blob||Number(media.blob.size)!==Number(file.size))continue;if(await blobsHaveSameContent(media.blob,file))return technique;}}return null;}
async function validatePdfFile(file){if(!file)return{ok:false,reason:"Fichier absent."};if(!/\.pdf$/i.test(file.name||"")&&!/application\/pdf/i.test(file.type||""))return{ok:false,reason:"Le fichier ne semble pas être un PDF."};if(!file.size)return{ok:false,reason:"Le fichier PDF est vide."};try{const bytes=new Uint8Array(await file.slice(0,1024).arrayBuffer()),header=String.fromCharCode(...bytes);if(!header.includes("%PDF-"))return{ok:false,reason:"La signature PDF est absente : fichier incorrect ou renommé."};return{ok:true};}catch(error){return{ok:false,reason:"Lecture du fichier impossible : "+(error.message||"erreur inconnue")};}}

function suggestOrphanPdfTitle(filename){
 const base=String(filename||"").replace(/\.pdf$/i,"").replace(/[_-]+/g," ").replace(/\s+/g," ").trim();
 return cleanTechniqueTitle(base)||"Technique à compléter";
}

async function analyzeOrphanPdfWithGemini(id){
 if(batchAnalysisRunning){toast("Une autre analyse Gemini est déjà en cours.");return;}
 const q=batchQueue.find(x=>x.id===id&&x.kind==="orphan-pdf");if(!q||!q.pdf||q.imported)return;
 const key=localStorage.getItem("wukong-gemini-api-key")||"";
 if(!key){toast("Configure d’abord la clé Gemini dans les paramètres généraux.");openSettings();return;}
 q.parsed=q.parsed||{name:suggestOrphanPdfTitle(q.pdf.name),category:"",description:"",steps:"",objectives:"",technicalCues:"",commonMistakes:"",equipment:"",chinese:"",pinyin:"",hasMartial:false};
 batchAnalysisRunning=true;q.geminiAnalysisStatus="running";q.geminiAnalysisError="";await saveJob(q);
 const status=$("#batchPreview").querySelector('[data-batch-status="'+id+'"]');
 const button=$("#batchPreview").querySelector('[data-orphan-analyze="'+id+'"]');if(button)button.disabled=true;
 $("#batchProgress").textContent="Analyse Gemini du PDF isolé : "+q.pdf.name+" — aucune vidéo n’est envoyée.";
 try{
  const file=await loadChunkedFile(q.pdf),validation=await validatePdfFile(file);if(!validation.ok)throw new Error("PDF refusé : "+validation.reason);
  try{q.pdfText=await extractPdfText(file);}catch(error){q.pdfText="";console.warn("Extraction locale du texte PDF impossible ; l’analyse Gemini continue.",error);}
  const result=await analyzePdfWithGemini(file,key);applyPdfAI(q,result);
  q.geminiAnalysisStatus="done";q.geminiAnalysisAt=Date.now();q.geminiAnalysisError="";
  if(status)status.textContent="Analyse Gemini terminée. Relis et corrige les champs avant de créer la fiche.";
  toast("Analyse du PDF terminée. Vérifie les informations proposées.");
 }catch(error){
  q.geminiAnalysisStatus="error";q.geminiAnalysisError=String(error?.message||error);
  if(status)status.textContent="Analyse non terminée : "+q.geminiAnalysisError+". Le PDF reste dans la file.";
  toast("Analyse impossible : "+q.geminiAnalysisError);
 }finally{
  await saveJob(q);batchAnalysisRunning=false;await renderBatchPreview();
  $("#batchProgress").textContent=q.geminiAnalysisStatus==="done"?"PDF analysé. Vérifie les propositions puis crée la fiche.":"Analyse PDF terminée avec une erreur ; le document reste disponible.";
 }
}
async function createTechniqueFromOrphanPdf(id){
 const q=batchQueue.find(x=>x.id===id&&x.kind==="orphan-pdf");if(!q||!q.pdf||q.imported)return;
 const row=$("#batchPreview").querySelector('[data-batch-row="'+id+'"]');if(!row)return;
 const title=String(row.querySelector('[data-orphan-new-title="'+id+'"]')?.value||"").trim();
 const category=String(row.querySelector('[data-orphan-new-category="'+id+'"]')?.value||"À déterminer");
 const status=row.querySelector('[data-batch-status="'+id+'"]'),button=row.querySelector('[data-orphan-create="'+id+'"]');
 if(title.length<3||title.length>75){if(status)status.textContent="Le titre doit contenir entre 3 et 75 caractères.";toast("Titre invalide.");return;}
 if(!CATEGORIES.some(c=>c[0]===category)&&category!=="À déterminer"){toast("Catégorie non reconnue.");return;}
 if(button)button.disabled=true;
 try{
  const pdfFile=await loadChunkedFile(q.pdf),validation=await validatePdfFile(pdfFile);
  if(!validation.ok)throw new Error("PDF refusé : "+validation.reason);
  const all=await allTech(),duplicate=await findExistingPdfByContent(all,pdfFile);
  if(duplicate)throw new Error("Ce PDF est déjà présent dans la fiche « "+(duplicate.name||"Sans titre")+" ». Utilise plutôt le rattachement à une fiche existante.");
  const parsed=q.parsed||{},now=Date.now(),record={id:crypto.randomUUID(),name:title,category,categories:category!=="À déterminer"?[category]:[],titleReviewVersion:0,titleReviewFingerprint:"",titleReviewIgnoredFingerprint:"",chinese:parsed.chinese||"",pinyin:parsed.pinyin||"",difficulty:"À déterminer",description:parsed.description||"",steps:parsed.steps||"",objectives:parsed.objectives||"",technicalCues:parsed.technicalCues||"",commonMistakes:parsed.commonMistakes||"",equipment:parsed.equipment||"",tags:[category].filter(x=>x&&x!=="À déterminer"),sourceUrl:"",sourceFederation:"",sourceGrade:"",sourceDocument:"",sourceDocumentTitle:pdfFile.name,sourcePage:"",pdfExtractedText:q.pdfText||"",geminiPdfAnalysis:q.aiResult||null,validationStatus:q.geminiAnalysisStatus==="done"?"préremplie depuis PDF — à vérifier":"à compléter",media:[{name:pdfFile.name,type:pdfFile.type||"application/pdf",blob:pdfFile,role:"pdf-original"}],favorite:false,createdAt:now,updatedAt:now,syncStatus:"local-only",needsReview:true};
  q.attachedTo=record.id;q._storageFiles={pdf:q.pdf};await commitImportedQueueItem(q,record);
  if(status)status.textContent="Nouvelle fiche « "+title+" » créée avec son PDF. La fiche est à compléter.";
  toast("Nouvelle fiche créée avec le PDF.");await renderBatchPreview();await renderHome();
 }catch(error){console.error("Création de fiche depuis PDF isolé impossible",error);if(status)status.textContent="Création non effectuée : "+(error.message||String(error))+". Le PDF reste dans la file.";toast("Création impossible : "+(error.message||String(error)));if(button)button.disabled=false;}
}
async function attachOrphanPdfToTechnique(id){
 const q=batchQueue.find(x=>x.id===id&&x.kind==="orphan-pdf");if(!q||!q.pdf)return;
 if(q.imported){toast("Ce PDF est déjà rattaché.");return;}
 const pdfFile=await loadChunkedFile(q.pdf),validation=await validatePdfFile(pdfFile);
 if(!validation.ok){toast("PDF refusé : "+validation.reason);return;}
 const row=$("#batchPreview").querySelector('[data-batch-row="'+id+'"]'),targetId=row?.querySelector('[data-orphan-target="'+id+'"]')?.value;
 if(!targetId){toast("Choisis d'abord une fiche existante.");return;}
 const all=await allTech(),target=all.find(t=>String(t.id)===String(targetId));
 if(!target){toast("La fiche choisie est introuvable.");return;}
 const duplicate=await findExistingPdfByContent(all,pdfFile),status=row?.querySelector('[data-batch-status="'+id+'"]');
 if(duplicate){
  if(String(duplicate.id)===String(target.id)){
   q.attachedTo=target.id;q._storageFiles={pdf:q.pdf};await commitImportedQueueItem(q,null);
   if(status)status.textContent="Ce PDF identique est déjà présent dans cette fiche : aucun doublon ajouté.";
   const button=row?.querySelector('[data-orphan-attach="'+id+'"]');if(button)button.disabled=true;toast("PDF déjà présent dans cette fiche.");return;
  }else{
   if(!confirm("Ce PDF est déjà présent dans « "+duplicate.name+" ».\n\nVeux-tu malgré tout le rattacher aussi à « "+target.name+" » ? Cela permet de partager une fiche source entre plusieurs techniques, sans créer un doublon dans la fiche cible.")){
    if(status)status.textContent="PDF déjà présent dans « "+duplicate.name+" ». Aucun média ajouté ; le document reste disponible dans la file.";
    return;
   }
  }
 }
 if(!confirm("Rattacher « "+q.pdf.name+" » à « "+target.name+" » ? Le contenu existant de la fiche ne sera pas remplacé."))return;
 const added=await appendNewMediaByContent(target,[{name:pdfFile.name,type:pdfFile.type||"application/pdf",blob:pdfFile,role:"pdf-original"}]);
 if(added)target.updatedAt=Date.now();
 q.attachedTo=target.id;q._storageFiles={pdf:q.pdf};await commitImportedQueueItem(q,added?target:null);
 if(status)status.textContent="PDF rattaché à « "+target.name+" ». La fiche n'a pas été écrasée.";
 const button=row?.querySelector('[data-orphan-attach="'+id+'"]');if(button)button.disabled=true;
 toast(added?"PDF rattaché à « "+target.name+" ».":"Ce PDF est déjà présent dans cette fiche.");
}
async function removeBatchQueueItem(id){const item=batchQueue.find(q=>q.id===id);if(!item)return;if(!confirm("Retirer « "+(item.video?.name||item.pdf?.name||"ce fichier")+" » de la file ? Les fiches déjà enregistrées et les médias associés ne seront pas supprimés."))return;try{await deleteImportChunks(id);await deleteJob(id);}catch(error){console.warn("Suppression de l’élément temporaire impossible ; il reste dans la file pour réessayer.",error);toast("Suppression incomplète : l’élément reste dans la file et pourra être retenté.");return;}batchQueue=batchQueue.filter(q=>q.id!==id);await renderBatchPreview();const remaining=batchQueue.length;$("#batchProgress").textContent=remaining?"Élément retiré. "+remaining+" élément(s) restent dans la file.":"File vide. Les fiches déjà enregistrées sont conservées.";$("#resumeBatchBtn").hidden=!remaining;$("#clearBatchBtn").hidden=!remaining;}
function restoreFile(value){if(value?.chunked)return value;if(value instanceof File)return value;return new File([value],value.name||"fichier",{type:value.type||"application/octet-stream",lastModified:value.lastModified||Date.now()});}
async function renderBatchPreview(){
 const existingTechniques=(await allTech()).filter(t=>!t.archivedAt);
 const videoJobs=batchQueue.filter(q=>q.kind!=="orphan-pdf");
 const pending=videoJobs.filter(q=>!q.imported).length,done=videoJobs.length-pending;
 const rows=batchQueue.map(q=>{
  if(q.kind==="orphan-pdf"){
   const suggestion=suggestTechniqueForOrphanPdf(q.pdf?.name||"",existingTechniques),suggestedId=suggestion?.technique?.id;
   const options=existingTechniques.map(t=>'<option value="'+escapeHTML(t.id)+'" '+(String(t.id)===String(suggestedId)?'selected':'')+'>'+escapeHTML(t.name||"Fiche sans titre")+' · '+escapeHTML(techniqueCategories(t).join(", ")||"Sans catégorie")+(String(t.id)===String(suggestedId)?' · suggestion':'')+'</option>').join("");
   const hint=suggestion?'Suggestion automatique : « '+escapeHTML(suggestion.technique.name||"Fiche sans titre")+' » ('+escapeHTML(suggestion.reason)+'). Vérifie avant de rattacher.':'Aucune correspondance suffisamment fiable : sélectionne manuellement la fiche.';
   const defaultTitle=suggestOrphanPdfTitle(q.pdf?.name||"");
   q.parsed=q.parsed||{name:defaultTitle,category:"",description:"",steps:"",objectives:"",technicalCues:"",commonMistakes:"",equipment:"",chinese:"",pinyin:"",hasMartial:false};
   const categoryOptions=["À déterminer",...CATEGORIES.map(c=>c[0])].map(value=>'<option value="'+escapeHTML(value)+'" '+(q.parsed.category===value?'selected':'')+'>'+escapeHTML(value)+'</option>').join("");
   const editField=(label,key)=>'<label class="batch-edit-field">'+label+'<textarea rows="2" data-edit-'+key+'="'+q.id+'">'+escapeHTML(q.parsed[key]||'')+'</textarea></label>';
   return '<article class="batch-item orphan-pdf-item" data-batch-row="'+q.id+'" data-batch-duplicate="0" data-batch-no-title="0" data-batch-orphan-pdf="1"><div class="batch-card-top"><b>PDF à rattacher</b><span class="batch-status is-warning">'+(q.imported?'Document rattaché':'Sans vidéo correspondante')+'</span></div><div class="batch-item-main"><h3>'+escapeHTML(q.pdf?.name||"Document PDF")+'</h3><p class="batch-file-name">Document conservé dans la file locale</p><label class="batch-edit-field">Fiche existante<select data-orphan-target="'+q.id+'"><option value="">Choisir une fiche…</option>'+options+'</select></label><small class="batch-row-status">'+hint+'</small><div class="batch-actions"><button type="button" class="secondary-btn" data-orphan-attach="'+q.id+'" '+(q.imported?'disabled':'')+'>Rattacher le PDF à cette fiche</button></div><div class="orphan-create-panel"><b>Créer une nouvelle fiche</b><button type="button" class="secondary-btn" data-orphan-analyze="'+q.id+'" '+(q.imported?'disabled':'')+'>'+(q.geminiAnalysisStatus==='done'?'Ré-analyser avec Gemini':'Analyser ce PDF avec Gemini')+'</button><label class="batch-edit-field">Titre de la fiche<input type="text" maxlength="75" data-edit-name="'+q.id+'" data-orphan-new-title="'+q.id+'" value="'+escapeHTML(q.parsed.name||defaultTitle)+'" '+(q.imported?'disabled':'')+'></label><label class="batch-edit-field">Catégorie<select data-edit-category="'+q.id+'" data-orphan-new-category="'+q.id+'" '+(q.imported?'disabled':'')+'>'+categoryOptions+'</select></label><details class="batch-more"><summary>Contenu technique à préremplir / corriger</summary><div class="batch-more-content">'+editField('Description','description')+editField('Étapes / déroulement','steps')+editField('Objectifs / applications martiales','objectives')+editField('Points techniques / consignes','technicalCues')+editField('Erreurs / corrections','commonMistakes')+editField('Matériel','equipment')+'<label class="batch-edit-field">Nom chinois<input data-edit-chinese="'+q.id+'" value="'+escapeHTML(q.parsed.chinese||'')+'"></label><label class="batch-edit-field">Pinyin<input data-edit-pinyin="'+q.id+'" value="'+escapeHTML(q.parsed.pinyin||'')+'"></label></div></details><button type="button" class="primary-btn" data-orphan-create="'+q.id+'" '+(q.imported?'disabled':'')+'>Créer une fiche avec ce PDF</button></div>'+(q.parsedBeforeReanalysis?'<button type="button" class="secondary-btn batch-restore-reanalysis" data-batch-restore-reanalysis="'+q.id+'">Restaurer la fiche précédente</button>':'')+'<small class="batch-row-status" data-batch-status="'+q.id+'">'+(q.imported?'PDF déjà rattaché.':"Le contenu de la fiche ne sera pas remplacé.")+'</small></div></article>';
  }
  if(!q.video){return '<article class="batch-item" data-batch-row="'+q.id+'" data-batch-duplicate="0" data-batch-no-title="0" data-batch-failed="'+(batchHasFailedImport(q)?'1':'0')+'"><div class="batch-card-top"><b>Élément incomplet</b><button type="button" class="secondary-btn batch-remove-item" data-batch-remove="'+q.id+'">Retirer</button></div><div class="batch-item-main"><p class="batch-file-name">Référence vidéo manquante ou illisible.</p><small class="batch-row-status" data-batch-status="'+q.id+'">'+escapeHTML(q.lastError||"Fichier temporaire à restaurer ou élément à retirer.")+'</small></div></article>';}
  const title=cleanTechniqueTitle(q.parsed.name),needsTitle=!title;
  const warning=q.pdfAmbiguous||q.textAmbiguous?"Association ambiguë : vérifie les fichiers.":q.pdfError?"PDF associé mais lecture impossible : "+q.pdfError:q.pdf?"PDF associé ("+(q.pdfMatchMethod||"correspondance exacte")+(q.pdfMatchScore>0?" · "+Math.round(q.pdfMatchScore*100)+" %":"")+") et "+(q.pdfText?"lu":"en attente de lecture"):"Aucun PDF associé";
  const duplicateLabel=!q.duplicateReviewed?"Doublons non vérifiés":(q.duplicateReview?.matches?.length?"Doublon(s) potentiel(s) à examiner":"Contrôle doublons effectué · aucun doublon évident");const status=q.imported?"Fiche enregistrée":needsTitle?"Titre à identifier / vérifier":q.parsed.hasMartial?"Informations extraites — à vérifier":"Informations incomplètes";
  const cats=CATEGORIES.map(c=>'<option value="'+escapeHTML(c[0])+'" '+(q.parsed.category===c[0]?"selected":"")+'>'+escapeHTML(c[0])+'</option>').join("");
  const field=(label,key,value,rows=2)=>'<label class="batch-edit-field">'+label+(rows===1?'<input data-edit-'+key+'="'+q.id+'" value="'+escapeHTML(value||"")+'">':'<textarea rows="'+rows+'" data-edit-'+key+'="'+q.id+'">'+escapeHTML(value||"")+'</textarea>')+'</label>';
  return '<article class="batch-item batch-item-v82" data-batch-row="'+q.id+'" data-batch-duplicate="'+(batchHasPotentialDuplicate(q)?'1':'0')+'" data-batch-no-title="'+(needsTitle?'1':'0')+'" data-batch-unreviewed="'+(!q.duplicateReviewed?'1':'0')+'" data-batch-failed="'+(batchHasFailedImport(q)?'1':'0')+'"><div class="batch-card-top"><label class="batch-select"><input type="checkbox" data-batch="'+q.id+'" '+(q.imported?'disabled':'checked')+'><span>Inclure</span></label><span class="batch-status '+(q.imported?'is-done':needsTitle?'is-warning':'')+'">'+escapeHTML(status)+'</span><button type="button" class="secondary-btn batch-remove-item" data-batch-remove="'+q.id+'">Retirer</button></div><div class="batch-item-main"><h3>'+escapeHTML(title||"Titre à vérifier")+'</h3><p class="batch-file-name">'+escapeHTML(q.video.name)+'</p><div class="batch-meta-line"><span>'+escapeHTML(warning)+'</span><span>'+(q.video.size/1048576).toFixed(1)+' Mo</span></div>'+(q.pdfCandidates?.length&&!q.imported?'<fieldset class="batch-edit-field"><legend>Choisir les PDF à associer à cette technique</legend><small>Tu peux cocher plusieurs documents. Chaque PDF sera conservé séparément dans la fiche.</small>'+q.pdfCandidates.map(c=>'<label class="batch-pdf-option"><input type="checkbox" data-pdf-candidate="'+q.id+'" value="'+escapeHTML(c.role)+'" '+((q.pdfs||[]).some(x=>x.role===c.role)?'checked':'')+'>'+escapeHTML(c.name)+'</label>').join("")+'</fieldset>':'')+(q.pdfNeedsConfirmation?'<label class="batch-edit-field batch-pdf-confirm"><input type="checkbox" data-confirm-pdf="'+q.id+'"> Confirmer que cette fiche PDF correspond bien à cette vidéo</label>':'')+'<label class="batch-edit-field batch-title-field">Titre de la technique *<input data-edit-name="'+q.id+'" value="'+escapeHTML(title)+'" placeholder="Ex. Projection par sacrifice" autocomplete="off"><small>'+(needsTitle?'Le nom du fichier ne sera pas utilisé comme titre. Identifie la technique dans le PDF ou saisis son nom.':'Titre proposé depuis le contenu : vérifie-le avant l’enregistrement.')+'</small></label><div class="batch-core-fields"><label class="batch-edit-field">Catégorie<select data-edit-category="'+q.id+'"><option value="">À déterminer</option>'+cats+'</select></label>'+'<span class="batch-difficulty-note">Difficulté : à déterminer après visionnage humain</span>'+'</div><details class="batch-more"><summary>Informations complémentaires <span>Nom chinois, description, étapes, source…</span></summary><div class="batch-more-content">'+field("Nom chinois","chinese",q.parsed.chinese,1)+field("Pinyin","pinyin",q.parsed.pinyin,1)+'<label class="batch-edit-field">Lien source Instagram / YouTube<input type="url" data-source-url="'+q.id+'" placeholder="https://…" value="'+escapeHTML(q.sourceUrl||"")+'"></label>'+field("Description technique","description",q.parsed.description,3)+field("Étapes / déroulement","steps",q.parsed.steps,4)+field("Objectifs / applications martiales","objectives",q.parsed.objectives,2)+field("Points techniques / consignes","technicalCues",q.parsed.technicalCues,2)+field("Erreurs / corrections","commonMistakes",q.parsed.commonMistakes,2)+field("Matériel","equipment",q.parsed.equipment,1)+'</div></details>'+(q.duplicateReview?.matches?.length?'<label class="batch-duplicate-confirm"><input type="checkbox" data-duplicate-confirm="'+q.id+'" '+(q.duplicateAccepted?'checked':'')+'>J’ai examiné les doublons potentiels et confirme vouloir continuer.</label>':'')+(q.parsedBeforeReanalysis?'<button type="button" class="secondary-btn batch-restore-reanalysis" data-batch-restore-reanalysis="'+q.id+'">Restaurer la fiche précédente</button>':'')+'<small class="batch-row-status" data-batch-status="'+q.id+'">'+escapeHTML(q.lastError||q.pdfError||status)+' · '+escapeHTML(duplicateLabel)+(q.duplicateReview?.matches?.length?' : '+escapeHTML(q.duplicateReview.matches.map(m=>m.type+' : '+m.name).join(' · ')):'')+'</small></div></article>';
 });
 const duplicateCount=videoJobs.filter(batchHasPotentialDuplicate).length,noTitleCount=videoJobs.filter(q=>!cleanTechniqueTitle(q.parsed?.name)).length,unreviewedCount=videoJobs.filter(q=>!q.duplicateReviewed).length,failedCount=videoJobs.filter(batchHasFailedImport).length;
 const filterBar='<div class="batch-filter-panel"><div class="batch-filter-heading"><b>Retrouver une fiche</b><small>Filtre les éléments sans modifier la file.</small><div class="batch-jump-actions"><button type="button" class="secondary-btn" data-batch-scroll="top">↑ Début</button><button type="button" class="secondary-btn" data-batch-scroll="bottom">↓ Fin</button></div></div><label class="batch-filter-search"><span>⌕</span><input id="batchQueueSearch" type="search" value="'+escapeHTML(batchQueueSearch)+'" placeholder="Rechercher un titre ou un nom de fichier…"></label><div class="batch-filter-chips" role="group" aria-label="Filtres de la file"><button type="button" class="batch-filter-chip '+(batchQueueFilter==="all"?"active":"")+'" data-batch-filter="all">Tous <b>'+batchQueue.length+'</b></button><button type="button" class="batch-filter-chip '+(batchQueueFilter==="orphan-pdf"?"active":"")+'" data-batch-filter="orphan-pdf">PDF isolés <b>'+batchQueue.filter(q=>q.kind==="orphan-pdf").length+'</b></button><button type="button" class="batch-filter-chip '+(batchQueueFilter==="duplicates"?"active":"")+'" data-batch-filter="duplicates">Doublons <b>'+duplicateCount+'</b></button><button type="button" class="batch-filter-chip '+(batchQueueFilter==="untitled"?"active":"")+'" data-batch-filter="untitled">Sans titre <b>'+noTitleCount+'</b></button><button type="button" class="batch-filter-chip '+(batchQueueFilter==="unreviewed"?"active":"")+'" data-batch-filter="unreviewed">À contrôler <b>'+unreviewedCount+'</b></button><button type="button" class="batch-filter-chip '+(batchQueueFilter==="failed"?"active":"")+'" data-batch-filter="failed">En échec / à reprendre <b>'+failedCount+'</b></button></div><small class="batch-filter-result" id="batchFilterResult"></small></div>';
 $("#batchPreview").innerHTML=filterBar+'<div class="batch-summary"><b>'+pending+' vidéo(s) à traiter</b><span>'+done+' enregistrée(s) · '+videoJobs.length+' vidéo(s) · '+batchQueue.filter(q=>q.kind==="orphan-pdf").length+' PDF isolé(s)</span></div>'+(rows.join("")||'<div class="empty">Aucun élément en attente.</div>');
 applyBatchQueueFilters();
 const analyzablePdfs=batchQueue.filter(q=>!q.imported&&q.pdf&&!q.pdfAmbiguous);$("#analyzePDFButton").disabled=batchAnalysisRunning||!analyzablePdfs.some(q=>q.geminiAnalysisStatus!=="done");const preflightOk=!!batchReanalysisPreflight?.report?.ready&&batchReanalysisPreflight.signature===batchReanalysisSignature(analyzablePdfs);$("#verifyBatchReanalysisBtn").disabled=batchAnalysisRunning||!analyzablePdfs.length;$("#reanalyzeAllBatchPdfsBtn").disabled=batchAnalysisRunning||!preflightOk;$("#reanalyzeAllBatchPdfsBtn").textContent="↻ Ré-analyser tous les PDF ("+analyzablePdfs.length+")";$("#pauseBatchGeminiBtn").disabled=!batchAnalysisRunning;$("#resumeBatchGeminiBtn").hidden=batchAnalysisRunning||!analyzablePdfs.some(q=>q.geminiAnalysisStatus!=="done");$("#scanBatchDuplicatesBtn").disabled=batchAnalysisRunning||!batchQueue.some(q=>q.kind!=="orphan-pdf"&&!q.imported);$("#importBatchBtn").disabled=batchAnalysisRunning||!batchQueue.some(q=>q.kind!=="orphan-pdf"&&!q.imported);
}
function batchHasPotentialDuplicate(q){return (q.duplicateReview?.matches||[]).some(match=>match.type!=="contrôle incomplet");}
function batchHasFailedImport(q){return !!q.lastError||["error","review"].includes(q.importResultStatus)||["interrupted","failed"].includes(q.state);}
function applyBatchQueueFilterButtons(){const host=$("#batchPreview");if(!host)return;host.querySelectorAll("[data-batch-filter]").forEach(button=>button.classList.toggle("active",button.dataset.batchFilter===batchQueueFilter));}
function applyBatchQueueFilters(){const host=$("#batchPreview");if(!host)return;const query=normalizeSearchText(batchQueueSearch),rows=[...host.querySelectorAll("[data-batch-row]")];let visible=0;for(const row of rows){const q=batchQueue.find(item=>String(item.id)===row.dataset.batchRow),searchText=normalizeSearchText([row.textContent,q?.parsed?.name,q?.video?.name,q?.pdf?.name,...(q?.pdfs||[]).map(item=>item.name),...(q?.pdfCandidates||[]).map(item=>item.name)].filter(Boolean).join(" ")),isDuplicate=row.dataset.batchDuplicate==="1",noTitle=row.dataset.batchNoTitle==="1",unreviewed=row.dataset.batchUnreviewed==="1",failed=row.dataset.batchFailed==="1";const orphanPdf=row.dataset.batchOrphanPdf==="1",matchesFilter=batchQueueFilter==="orphan-pdf"?orphanPdf:batchQueueFilter==="duplicates"?isDuplicate:batchQueueFilter==="untitled"?noTitle:batchQueueFilter==="unreviewed"?unreviewed:batchQueueFilter==="failed"?failed:true;const matchesSearch=!query||searchText.includes(query);row.hidden=!(matchesFilter&&matchesSearch);if(!row.hidden)visible++;}const result=$("#batchFilterResult");if(result)result.textContent=visible+" élément(s) affiché(s) sur "+rows.length+". Les éléments masqués restent dans la file.";const videos=batchQueue.filter(q=>q.kind!=="orphan-pdf");const counts={all:rows.length,duplicates:videos.filter(batchHasPotentialDuplicate).length,untitled:videos.filter(q=>!cleanTechniqueTitle(q.parsed?.name)).length,unreviewed:videos.filter(q=>!q.duplicateReviewed).length,failed:videos.filter(batchHasFailedImport).length,"orphan-pdf":batchQueue.filter(q=>q.kind==="orphan-pdf").length};for(const [key,value] of Object.entries(counts)){const badge=host.querySelector('[data-batch-filter="'+key+'"] b');if(badge)badge.textContent=value;}}
async function commitPreparedBatch(items,previous){
 await new Promise((resolve,reject)=>{let settled=false;const transaction=db.transaction(JOB_STORE,"readwrite"),store=transaction.objectStore(JOB_STORE),fail=error=>{if(settled)return;settled=true;reject(error||new Error("Validation du nouveau lot impossible."));};for(const item of items)store.put({...item,state:"ready",activationState:"active",preparationOnly:false});for(const old of previous)store.put({...old,state:"retired"});transaction.oncomplete=()=>{if(settled)return;settled=true;resolve();};transaction.onerror=()=>fail(transaction.error);transaction.onabort=()=>fail(transaction.error||new Error("Validation du nouveau lot annulée."));});
 for(const item of items){item.state="ready";item.activationState="active";item.preparationOnly=false;}
}
async function cleanupRetiredImportJobs(items){for(const item of items){try{await deleteImportChunks(item.id);await deleteJob(item.id);}catch(error){console.warn("Nettoyage d’un ancien lot impossible ; il sera retenté au prochain démarrage",error);}}}
async function deleteJobsAtomically(ids){if(!ids.length)return;await new Promise((resolve,reject)=>{let settled=false;const transaction=db.transaction(JOB_STORE,"readwrite"),fail=error=>{if(settled)return;settled=true;reject(error||new Error("Remplacement de la file impossible."));};const store=transaction.objectStore(JOB_STORE);for(const id of ids)store.delete(id);transaction.oncomplete=()=>{if(settled)return;settled=true;resolve();};transaction.onerror=()=>fail(transaction.error);transaction.onabort=()=>fail(transaction.error||new Error("Remplacement de la file annulé."));});}

function batchZipMime(path){
 const ext=String(path).split(".").pop().toLowerCase();
 const videoMimes={mp4:"video/mp4",mov:"video/quicktime",m4v:"video/x-m4v",webm:"video/webm",avi:"video/x-msvideo",mkv:"video/x-matroska","3gp":"video/3gpp"};
 return ext==="pdf"?"application/pdf":videoMimes[ext]||(/^(txt|md|json|csv|srt|vtt)$/.test(ext)?"text/plain":"application/octet-stream");
}
async function expandZipArchives(selectedFiles,globalCategory){
 const files=[...selectedFiles],archives=files.filter(f=>/\.zip$/i.test(f.name||"")||/application\/(?:zip|x-zip-compressed)/i.test(f.type||""));
 const readers=[],sources=files.filter(f=>!archives.includes(f)).map(file=>({name:file.name,type:file.type||"application/octet-stream",size:file.size,lastModified:file.lastModified||Date.now(),webkitRelativePath:file.webkitRelativePath||file.name,store:async(jobId,role)=>persistBlobInChunks(file,file,jobId,role)}));
 if(!archives.length)return{files:sources,close:async()=>{}};
 const zipApi=window.WukongZip||(window.WukongZipPromise?await window.WukongZipPromise:null);
 if(!zipApi?.ZipReader||!zipApi?.BlobReader||typeof WritableStream==="undefined")throw new Error("Le lecteur ZIP sécurisé n’est pas encore chargé ou les flux de fichiers ne sont pas pris en charge. Vérifie la connexion puis recharge l’application.");
 const isAndroid=/Android/i.test(navigator.userAgent||"");
 // Les limites portent sur le contenu réellement extrait, pas sur le poids compressé du ZIP.
 // Le ZIP est lu par accès aléatoire et chaque entrée est écrite en morceaux de 1 Mio dans IndexedDB.
 const MAX_ENTRIES=5000,MAX_SINGLE=(isAndroid?2:4)*1024*1024*1024,MAX_RATIO=1500;
 const MAX_TOTAL=(isAndroid?8:20)*1024*1024*1024;
 let totalExpanded=0,totalEntries=0;
 try{
  for(let a=0;a<archives.length;a++){
   const archive=archives[a],archiveId=crypto.randomUUID();
   $("#batchProgress").textContent="Lecture de l’index ZIP "+(a+1)+"/"+archives.length+" : "+archive.name;
   const reader=new zipApi.ZipReader(new zipApi.BlobReader(archive),{strictness:"balanced"});
   readers.push(reader);
   const entries=[];
   for await(const entry of reader.getEntriesGenerator({filenameValidation:"strict"})){
    totalEntries++;
    if(totalEntries>MAX_ENTRIES)throw new Error("Archive trop volumineuse en nombre de fichiers (limite : "+MAX_ENTRIES+"). Répartis les fichiers en plusieurs ZIP.");
    entries.push(entry);
   }
   if(reader.warnings?.length)console.warn("Avertissements ZIP",archive.name,reader.warnings);
   for(let i=0;i<entries.length;i++){
    const entry=entries[i],path=String(entry.filename||"").replace(/\\/g,"/");
    if(entry.directory||path.split("/").some(part=>part==="__MACOSX"||part.startsWith("._")))continue;
    if(entry.encrypted)throw new Error("Archive protégée par mot de passe non prise en charge : "+path);
    if(entry.symlink)throw new Error("Lien symbolique refusé dans l’archive : "+path);
    if(path.startsWith("/")||/^[a-z]:/i.test(path)||path.split("/").some(part=>part===".."||part==="."))throw new Error("Chemin de fichier dangereux détecté dans "+archive.name+" : "+path);
    if(!/\.(mp4|mov|m4v|webm|avi|mkv|3gp|pdf|txt|md|json|csv|srt|vtt)$/i.test(path))continue;
    const size=Number(entry.uncompressedSize||0),compressed=Number(entry.compressedSize||0);
    if(!Number.isFinite(size)||size<0||size>MAX_SINGLE)throw new Error("Fichier extrait trop volumineux ou taille invalide pour cet appareil (limite : "+(MAX_SINGLE/1073741824).toFixed(0)+" Go) : "+path);
    if(size===0)continue;
    if((compressed===0&&size>0)||(compressed>0&&size/compressed>MAX_RATIO))throw new Error("Taux de compression anormalement élevé : "+path+". Archive refusée par sécurité.");
    totalExpanded+=size;
    if(totalExpanded>MAX_TOTAL)throw new Error("Taille totale décompressée supérieure à la limite de "+(MAX_TOTAL/1073741824).toFixed(0)+" Go pour cet appareil. Prépare plusieurs lots ZIP.");
    const name=path.split("/").pop(),type=batchZipMime(path),relativePath=archive.name+"/"+path;
    sources.push({name,type,size,lastModified:archive.lastModified||Date.now(),webkitRelativePath:relativePath,wukongArchiveName:archive.name,wukongArchiveId:archiveId,wukongGlobalCategory:globalCategory||"",store:async(jobId,role)=>{
     $("#batchProgress").textContent="Extraction et sauvegarde par morceaux · "+name;
     return storeZipEntryInChunks(entry,{name,type,size,lastModified:archive.lastModified||Date.now(),webkitRelativePath:relativePath},jobId,role,MAX_SINGLE);
    }});
    $("#batchProgress").textContent="Indexation ZIP · "+archive.name+" · "+(i+1)+"/"+entries.length+" fichiers";
   }
  }
  if(!sources.length)throw new Error("Aucun PDF, vidéo ou descriptif exploitable n’a été trouvé dans les ZIP.");
  return{files:sources,close:async()=>{for(const reader of readers){try{await reader.close();}catch(error){console.warn("Fermeture du lecteur ZIP impossible",error);}}}};
 }catch(error){for(const reader of readers){try{await reader.close();}catch(closeError){}}throw error;}
}
function describeImportStorageError(error){
 const name=String(error?.name||""),message=String(error?.message||"");
 if(name==="QuotaExceededError"||/quota|disk.?full|storage.?full|espace.*insuffisant/i.test(message))return "Espace de stockage du navigateur insuffisant. La préparation a été interrompue sans remplacer l’ancienne file. Libère de l’espace sur le téléphone, ferme les autres onglets Wukong, puis relance avec un lot plus petit.";
 return message||"erreur inconnue";
}
function classifyBatchImportFile(file){
 const name=String(file?.name||"").toLowerCase(),type=String(file?.type||"").toLowerCase();
 if(/\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i.test(name))return "video";
 if(/\.pdf$/i.test(name))return "pdf";
 if(/\.(txt|md|json|csv|srt|vtt)$/i.test(name))return "text";
 if(type.startsWith("video/"))return "video";
 if(type==="application/pdf")return "pdf";
 return "other";
}
async function prepareBatch(){
 const selected=[...($("#batchFiles").files||[]),...($("#batchFolder").files||[]),...($("#batchZipFiles").files||[])],globalCategory=$("#batchGlobalCategory")?.value||"";const reportHost=$("#batchImportReport");if(reportHost)reportHost.hidden=true;
 const hasZip=selected.some(file=>/\.zip$/i.test(file.name||"")||/application\/(?:zip|x-zip-compressed)/i.test(file.type||""));
 if(hasZip&&!globalCategory){toast("Choisis une catégorie globale avant de préparer les ZIP.");return;}
 let sourceSet=null,previousReport=null,previousHistory=[],previousHistoryRaw=null;
 try{sourceSet=await expandZipArchives(selected,globalCategory);}
 catch(error){console.error("Lecture ZIP impossible",error);$("#batchProgress").textContent="Préparation interrompue : "+(error.message||"erreur inconnue")+". La file existante est conservée.";toast("ZIP non préparé : "+(error.message||"erreur de lecture"));return;}
 try{
  // Ne jamais fusionner deux sources sur leur seul chemin, nom, taille ou horodatage : deux ZIP distincts peuvent contenir des fichiers différents avec les mêmes métadonnées.
  const unique=sourceSet.files,sourceIds=new Map(unique.map((file,index)=>[file,"source-"+(index+1)])),fileKinds=new Map(unique.map(file=>[file,classifyBatchImportFile(file)]));
   const videos=unique.filter(file=>fileKinds.get(file)==="video");
   const pdfs=unique.filter(file=>fileKinds.get(file)==="pdf");
   const texts=unique.filter(file=>fileKinds.get(file)==="text");
   if(!videos.length&&!pdfs.length){toast("Aucune vidéo ni aucun PDF trouvé dans la sélection");return;}
  const previous=await allJobs();previousReport=loadLastBatchImportReport();previousHistory=loadBatchImportHistory();previousHistoryRaw=localStorage.getItem("wukong-batch-import-history-v1");
  if(previous.length&&!confirm("Une ancienne file d’import contient "+previous.length+" élément(s). La remplacer ? Elle restera intacte si la préparation est annulée ou échoue."))return;
  const total=unique.reduce((n,f)=>n+Number(f.size||0),0);
  let estimate=null,free=null,quotaKnown=false;
  try{estimate=navigator.storage?.estimate?await navigator.storage.estimate():null;free=estimate&&Number.isFinite(estimate.quota)?Math.max(0,estimate.quota-(estimate.usage||0)):null;quotaKnown=free!==null;}catch(error){console.warn("Estimation du stockage indisponible ; préparation maintenue avec avertissement.",error);}
  const isAndroid=/Android/i.test(navigator.userAgent||""),unknownLimit=isAndroid?250:500;
  if(!quotaKnown&&total>unknownLimit*1024*1024&&!confirm("Le navigateur ne permet pas de vérifier l’espace disponible et ce lot dépasse "+unknownLimit+" Mo. L’import peut échouer si le stockage local est limité. Continuer ? L’ancienne file restera conservée si la préparation échoue.")){toast("Préparation annulée : espace libre non vérifiable.");return;}
  if(free!==null){
   const reserve=Math.min(free*0.15,Math.max(32*1024*1024,(estimate.quota||0)*0.03));
   const overlapFactor=isAndroid?1.25:1.15;
   const required=total*overlapFactor+reserve;
   if(required>free){toast("Espace disponible insuffisant : ce lot nécessite environ "+formatBytes(required)+" avec marge de sécurité, contre "+formatBytes(free)+" disponibles. L’ancienne file est conservée.");$("#batchProgress").textContent="Préparation annulée avant extraction : espace de stockage insuffisant. Réduis le lot ou libère de l’espace.";return;}
  }
  if(!confirm("Préparer "+videos.length+" vidéo(s), "+pdfs.length+" PDF et "+texts.length+" descriptif(s) ?\nTaille totale : "+(total/1073741824).toFixed(2)+" Go. Les éléments seront extraits un par un et enregistrés dans la file locale. L’ancienne file ne sera remplacée qu’une fois le nouveau lot entièrement préparé."))return;
  $("#prepareBatchBtn").disabled=true;
  const createdIds=[],batchId=crypto.randomUUID();let oldQueueReplaced=false;
  batchQueue=[];let pairs=0,ambiguous=0,unmatched=0,pdfRead=0,pdfErrors=0;
  try{
   if(!videos.length){
    for(let i=0;i<pdfs.length;i++){
     const id=crypto.randomUUID();createdIds.push(id);await saveJob({id,state:"staged",batchId,activationState:"staging",createdAt:Date.now()});const pdf=await pdfs[i].store(id,"pdf"),pdfFile=await loadChunkedFile(pdf),validation=await validatePdfFile(pdfFile);
     if(!validation.ok)throw new Error("PDF refusé (« "+pdf.name+" ») : "+validation.reason);
     const q={id,state:"staged",batchId,activationState:"staging",batchInputCounts:{extracted:unique.length,videos:videos.length,pdfs:pdfs.length,texts:texts.length},kind:"orphan-pdf",video:null,pdf,descriptor:null,sourceIds:[sourceIds.get(pdfs[i])].filter(Boolean),imported:false,createdAt:Date.now()};
     await saveJob(q);batchQueue.push(q);
     $("#batchProgress").textContent="PDF isolé sauvegardé · "+(i+1)+"/"+pdfs.length;
    }
    if(batchQueue.length>unique.length)throw new Error("Anomalie de comptage : "+batchQueue.length+" éléments préparés pour "+unique.length+" fichiers extraits. L’ancienne file est conservée.");
    for(const item of batchQueue){item.batchInputCounts={...(item.batchInputCounts||{}),queueItems:batchQueue.length};await saveJob(item);}
   const preparedManifest=validatePreparedBatchManifest(unique,batchQueue,sourceIds);
   const initialReport={batchId,input:{extracted:unique.length,videos:videos.length,pdfs:pdfs.length,texts:texts.length,queueItems:batchQueue.length,videoQueueItems:batchQueue.filter(item=>item.kind!=="orphan-pdf").length,orphanPdfItems:batchQueue.filter(item=>item.kind==="orphan-pdf").length},manifest:preparedManifest,results:[],createdAt:Date.now()};
   if(!persistBatchImportReport(initialReport))throw new Error("Impossible de sauvegarder le bilan initial du ZIP. L’ancienne file reste conservée ; vérifie l’espace de stockage local.");
   await commitPreparedBatch(batchQueue,previous);await cleanupRetiredImportJobs(previous);oldQueueReplaced=true;
    await renderBatchPreview();$("#batchProgress").textContent=batchQueue.length+" PDF isolé(s) ajoutés à la file. Choisis une fiche existante pour rattacher chaque document.";
    $("#resumeBatchBtn").hidden=false;$("#clearBatchBtn").hidden=false;return;
   }
   const usedPdfs=new Set();
   for(let i=0;i<videos.length;i++){
    const videoSource=videos[i],pm=matchingFile(videoSource,pdfs),tm=matchingFile(videoSource,texts);
    const pdfSource=pm.file,descriptorSource=tm.file;
    if(pdfSource||descriptorSource)pairs++;
    if(pm.ambiguous||tm.ambiguous)ambiguous++;
    if(!pdfSource&&!descriptorSource)unmatched++;
    const id=crypto.randomUUID();createdIds.push(id);await saveJob({id,state:"preparing",batchId,activationState:"staging",createdAt:Date.now()});
    const video=await videoSource.store(id,"video"),pdf=pdfSource&&!pm.ambiguous?await pdfSource.store(id,"pdf"):null,descriptor=descriptorSource&&!tm.ambiguous?await descriptorSource.store(id,"descriptor"):null,pdfCandidates=[];if(pm.ambiguous&&Array.isArray(pm.candidates)){for(let c=0;c<pm.candidates.length;c++){const candidate=pm.candidates[c],role="pdf-candidate-"+c,stored=await candidate.store(id,role);usedPdfs.add(candidate);pdfCandidates.push({name:candidate.name,size:candidate.size,role,sourceId:sourceIds.get(candidate)||null,meta:stored});}}
    let pdfFile=null,raw="",pdfText="",pdfError="";
    if(pdfSource&&!pm.ambiguous){pdfFile=await loadChunkedFile(pdf);const validation=await validatePdfFile(pdfFile);if(!validation.ok)throw new Error("PDF refusé (« "+pdf.name+" ») : "+validation.reason);usedPdfs.add(pdfSource);}
    if(descriptor){const descriptorFile=await loadChunkedFile(descriptor);raw=await descriptorFile.text();if(/\.json$/i.test(descriptor.name)){try{const obj=JSON.parse(raw);raw=typeof obj==="string"?obj:Object.entries(obj).map(([k,v])=>k+": "+(typeof v==="string"?v:JSON.stringify(v))).join("\n");}catch(e){}}}
    if(pdf){try{if(!pdfFile)pdfFile=await loadChunkedFile(pdf);$("#batchProgress").textContent="Lecture PDF "+(i+1)+"/"+videos.length+" : "+pdf.name;pdfText=await extractPdfText(pdfFile,(page,totalPages)=>{$("#batchProgress").textContent="Lecture PDF "+(i+1)+"/"+videos.length+" · page "+page+"/"+totalPages+" : "+pdf.name;});pdfRead++;if(!pdfText.trim())pdfError="Aucun texte sélectionnable dans ce PDF (document probablement scanné).";}catch(e){pdfError=e.message;pdfErrors++;}}
    const parsed=parseBatchText([pdfText,raw].filter(Boolean).join("\n\n"),video.name);parsed.text="";
    const inheritedCategory=videoSource.wukongGlobalCategory||globalCategory||"";if(inheritedCategory)parsed.category=inheritedCategory;
    const q={id,state:"staged",batchId,activationState:"staging",batchInputCounts:{extracted:unique.length,videos:videos.length,pdfs:pdfs.length,texts:texts.length},video,pdf,descriptor,pdfCandidates,pdfText,descriptorText:raw,sourceIds:[videoSource,pdfSource,descriptorSource].map(file=>sourceIds.get(file)).filter(Boolean),pdfError,pdfAmbiguous:!!pm.ambiguous,textAmbiguous:!!tm.ambiguous,pdfMatchMethod:pm.method||"",textMatchMethod:tm.method||"",pdfMatchScore:pm.score||0,textMatchScore:tm.score||0,pdfNeedsConfirmation:!!pm.needsConfirmation,textNeedsConfirmation:!!tm.needsConfirmation,parsed,globalCategory:inheritedCategory,archiveName:videoSource.wukongArchiveName||"",aiResult:null,sourceUrl:"",imported:false,createdAt:Date.now()};
    await saveJob(q);batchQueue.push(q);
    $("#batchProgress").textContent="Fiche préparée et sauvegardée · "+(i+1)+"/"+videos.length;
   }
   const orphanPdfs=pdfs.filter(file=>!usedPdfs.has(file));
   for(let i=0;i<orphanPdfs.length;i++){
    const id=crypto.randomUUID();createdIds.push(id);await saveJob({id,state:"preparing",batchId,activationState:"staging",createdAt:Date.now()});const pdf=await orphanPdfs[i].store(id,"pdf"),pdfFile=await loadChunkedFile(pdf),validation=await validatePdfFile(pdfFile);
    if(!validation.ok)throw new Error("PDF refusé (« "+pdf.name+" ») : "+validation.reason);
    const orphan={id,state:"staged",batchId,activationState:"staging",batchInputCounts:{extracted:unique.length,videos:videos.length,pdfs:pdfs.length,texts:texts.length},kind:"orphan-pdf",video:null,pdf,descriptor:null,sourceIds:[sourceIds.get(orphanPdfs[i])].filter(Boolean),imported:false,createdAt:Date.now()};
    await saveJob(orphan);batchQueue.push(orphan);
    $("#batchProgress").textContent="PDF sans vidéo sauvegardé · "+(i+1)+"/"+orphanPdfs.length;
   }
   if(batchQueue.length>unique.length)throw new Error("Anomalie de comptage : "+batchQueue.length+" éléments préparés pour "+unique.length+" fichiers extraits. Le nouveau lot n’a pas remplacé l’ancienne file.");
   for(const item of batchQueue){item.batchInputCounts={...(item.batchInputCounts||{}),queueItems:batchQueue.length};await saveJob(item);}
   const preparedManifest=validatePreparedBatchManifest(unique,batchQueue,sourceIds);
   const initialReport={batchId,input:{extracted:unique.length,videos:videos.length,pdfs:pdfs.length,texts:texts.length,queueItems:batchQueue.length,videoQueueItems:batchQueue.filter(item=>item.kind!=="orphan-pdf").length,orphanPdfItems:batchQueue.filter(item=>item.kind==="orphan-pdf").length},manifest:preparedManifest,results:[],createdAt:Date.now()};
   if(!persistBatchImportReport(initialReport))throw new Error("Impossible de sauvegarder le bilan initial du ZIP. L’ancienne file reste conservée ; vérifie l’espace de stockage local.");
   await commitPreparedBatch(batchQueue,previous);await cleanupRetiredImportJobs(previous);oldQueueReplaced=true;
   await renderBatchPreview();
   $("#batchProgress").textContent=videos.length+" vidéo(s) préparée(s) · "+pdfRead+" PDF lu(s) · "+pdfErrors+" erreur(s) PDF · "+pairs+" paire(s) · "+ambiguous+" association(s) ambiguë(s) · "+unmatched+" vidéo(s) sans document · "+orphanPdfs.length+" PDF sans vidéo correspondante"+(orphanPdfs.length?" : "+orphanPdfs.map(f=>f.name).join(", "):"")+". Nouveau lot enregistré ; ancienne file remplacée.";
  }catch(error){
   console.error(error);
   if(!oldQueueReplaced){for(const id of createdIds){try{const staged=(await allJobs()).find(item=>String(item.id)===String(id));if(staged){staged.state="interrupted";staged.activationState="staging";staged.preparationOnly=true;staged.lastError="Préparation interrompue : sources et morceaux conservés hors de la file active. "+describeImportStorageError(error);staged.interruptedAt=Date.now();await saveJob(staged);}}catch(preserveError){console.warn("Marqueur de récupération non actualisé ; les morceaux et travaux existants ne sont pas supprimés.",preserveError);}}try{if(previousReport)localStorage.setItem("wukong-last-batch-import-report",JSON.stringify(previousReport));else localStorage.removeItem("wukong-last-batch-import-report");if(previousHistoryRaw===null)localStorage.removeItem("wukong-batch-import-history-v1");else localStorage.setItem("wukong-batch-import-history-v1",previousHistoryRaw);}catch(rollbackError){console.warn("Restauration du bilan antérieur impossible ; les marqueurs IndexedDB restent conservés pour diagnostic.",rollbackError);}}
   batchQueue=[];await restoreBatchQueue();
   const reason=describeImportStorageError(error);
   $("#batchProgress").textContent="Préparation interrompue : "+reason+(oldQueueReplaced?". Le nouveau lot reste enregistré dans la file.":". L’ancienne file a été conservée ; relance après correction.");
   if(/QuotaExceededError|quota|disk.?full|storage.?full|espace.*insuffisant/i.test(String(error?.name||"")+" "+String(error?.message||"")))toast("Stockage plein : réduis le lot ou libère de l’espace sur l’appareil.");
  }finally{$("#prepareBatchBtn").disabled=false;}
 }finally{try{await sourceSet.close();}catch(error){console.warn("Fermeture des archives ZIP impossible",error);}}
}
async function cleanupImportedQueueChunks(q,extraMetas=[]){
 const all=[q.video,q.pdf,q.descriptor,...(q.pdfs||[]),...(q.cleanupMetas||[]),...(extraMetas||[]),...(q.pdfCandidates||[]).map(candidate=>candidate.meta)];
 const seen=new Set(),metas=all.filter(meta=>{if(!meta?.chunked)return false;const key=meta.jobId+"|"+meta.role;if(seen.has(key))return false;seen.add(key);return true;});
 let complete=true;
 for(const meta of metas){try{await deleteImportChunks(meta.jobId,meta.role);}catch(error){complete=false;console.warn("Nettoyage différé des morceaux d’un import terminé impossible ; le marqueur de reprise est conservé.",error);}}
 return complete;
}
async function summarizeImportChunks(){
 return await new Promise((resolve,reject)=>{
  const grouped=new Map();let settled=false,transaction;
  const fail=error=>{if(settled)return;settled=true;reject(error||new Error("Lecture du stockage des morceaux impossible."));};
  try{transaction=db.transaction(CHUNK_STORE,"readonly");const request=transaction.objectStore(CHUNK_STORE).openCursor();
   request.onsuccess=()=>{const cursor=request.result;if(!cursor)return;const chunk=cursor.value,key=String(chunk.jobId)+"|"+String(chunk.role),index=Number(chunk.index),bytes=Number(chunk.blob?.size||0);let item=grouped.get(key);if(!item){item={count:0,bytes:0,minIndex:Infinity,maxIndex:-Infinity,invalidIndex:false,sizes:new Map()};grouped.set(key,item);}item.count++;item.bytes+=bytes;if(!Number.isInteger(index)||index<0)item.invalidIndex=true;else{item.minIndex=Math.min(item.minIndex,index);item.maxIndex=Math.max(item.maxIndex,index);item.sizes.set(index,bytes);}cursor.continue();};
   request.onerror=()=>fail(request.error);
   transaction.oncomplete=()=>{if(!settled){settled=true;resolve(grouped);}};
   transaction.onerror=()=>fail(transaction.error);
   transaction.onabort=()=>fail(transaction.error||new Error("Lecture du diagnostic annulée."));
  }catch(error){fail(error);}
 });
}
async function collectImportDiagnostics(){
 const jobs=(await allJobs()).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
 const grouped=await summarizeImportChunks(),referencedChunkKeys=new Set();
 for(const job of jobs){
  const metas=[job.video,job.pdf,job.descriptor,...(job.pdfs||[]),...(job.pdfCandidates||[]).map(item=>item.meta),...(job.cleanupMetas||[]),...(job.repairHistory||[]).flatMap(entry=>(entry.changes||[]).flatMap(change=>[change.oldMeta,change.newMeta]))];
  for(const meta of metas)if(meta?.chunked)referencedChunkKeys.add(String(meta.jobId||job.id)+"|"+String(meta.role||""));
 }
 const orphanedChunks=[...grouped.entries()].filter(([key])=>!referencedChunkKeys.has(key)).map(([key,summary])=>({key,jobId:key.split("|")[0],role:key.split("|").slice(1).join("|"),chunks:summary.count,bytes:summary.bytes,indexes:[...summary.sizes.keys()].sort((a,b)=>a-b),duplicateIndexes:Math.max(0,summary.count-summary.sizes.size),invalidIndex:summary.invalidIndex}));
 const describeMeta=(job,meta)=>{
  if(!meta?.chunked)return {name:meta?.name||"Fichier",role:meta?.role||"fichier",chunked:false,expected:0,actual:0,expectedBytes:Number(meta?.size||0),actualBytes:Number(meta?.size||0),integrity:"non découpé",hasFingerprint:!!meta?.fingerprint};
  const key=String(meta.jobId||job.id)+"|"+String(meta.role||"");
  const summary=grouped.get(key)||{count:0,bytes:0,minIndex:Infinity,maxIndex:-Infinity,invalidIndex:false,sizes:new Map()};
  const size=Number(meta.size||0),expected=Math.ceil(size/(1024*1024));
  const valid=summary.count===expected&&!summary.invalidIndex&&summary.sizes.size===expected&&(expected===0||summary.minIndex===0&&summary.maxIndex===expected-1)&&summary.bytes===size&&Array.from(summary.sizes).every(([index,bytes])=>bytes===Math.min(1024*1024,size-index*1024*1024));
  return {name:meta.name||"Fichier",role:meta.role||"fichier",chunked:true,expected,actual:summary.count,expectedBytes:size,actualBytes:summary.bytes,integrity:valid?"intègre":"incomplet ou désordonné",hasFingerprint:!!meta.fingerprint};
 };
 const rows=jobs.map(job=>{
  const entries=[{meta:job.video,target:"video"},{meta:job.pdf,target:"pdf"},{meta:job.descriptor,target:"descriptor"},...(job.pdfs||[]).map((meta,index)=>({meta,target:"pdfs:"+index})),...(job.pdfCandidates||[]).map((item,index)=>({meta:item.meta,target:"pdfCandidates:"+index})),...(job.cleanupMetas||[]).map((meta,index)=>({meta,target:"cleanupMetas:"+index}))].filter(item=>item.meta);
  const unique=new Map();for(const entry of entries){const meta=entry.meta,key=meta.chunked?String(meta.jobId||job.id)+"|"+String(meta.role):String(meta.name)+"|"+String(meta.size);if(!unique.has(key)){const file=describeMeta(job,meta);file.target=entry.target;file.repairType=entry.target==="video"?"video":entry.target==="descriptor"?"descriptor":entry.target==="pdf"||entry.target.startsWith("pdfs:")||entry.target.startsWith("pdfCandidates:")?"pdf":null;unique.set(key,file);}}
  const files=[...unique.values()],bad=files.filter(file=>file.integrity!=="intègre"&&file.integrity!=="non découpé");
  const state=job.imported?"fiche déjà intégrée":job.preparationOnly?"lot ZIP non activé":job.state==="interrupted"?"préparation interrompue":job.geminiAnalysisStatus==="error"?"erreur Gemini":job.geminiAnalysisStatus==="pending"?"analyse Gemini en attente":job.geminiAnalysisStatus==="running"?"analyse à reprendre":job.geminiAnalysisStatus==="done"?"analyse Gemini terminée":job.state||"état non précisé";
  return {id:job.id,name:job.video?.name||job.pdf?.name||job.descriptor?.name||"Élément sans nom",state,gemini:job.geminiAnalysisStatus||"non lancée",lastError:job.lastError||job.pdfError||job.geminiAnalysisError||"",files,integrity:bad.length?"à vérifier":files.length?"contrôlé":"aucun média référencé",diagnosticLastCheck:job.diagnosticLastCheck||null,repairHistory:(job.repairHistory||[]).map(entry=>({id:entry.id,at:entry.at,kind:entry.kind,status:entry.status,files:(entry.changes||[]).map(change=>change.newMeta?.name||change.oldMeta?.name||"Fichier")})),createdAt:job.createdAt||null,imported:!!job.imported,sourceIdCount:Array.isArray(job.sourceIds)?job.sourceIds.filter(value=>value!==null&&value!==undefined&&String(value).trim()!=="").length:0,sourceIdsMissing:!!job.imported&&(!Array.isArray(job.sourceIds)||!job.sourceIds.some(value=>value!==null&&value!==undefined&&String(value).trim()!=="")),preparationOnly:!!job.preparationOnly};
 });
 Object.defineProperty(rows,"orphanedChunks",{value:orphanedChunks,enumerable:false});
 return rows;
}
async function exportOrphanedChunkGroup(jobId,role){
 const host=$("#importDiagnostics"),key=String(jobId)+"|"+String(role);
 const known=JSON.parse(host?.dataset.orphanedChunks||"[]").find(item=>item.key===key);
 if(!known){toast("Ce groupe n’est plus répertorié comme orphelin. Actualise le diagnostic.");return false;}
 let records;
 try{records=await committedStoreRequest(CHUNK_STORE,"readonly",store=>store.index("byJobRole").getAll(IDBKeyRange.only([jobId,role])));}
 catch(error){toast("Lecture du groupe impossible : "+(error.message||String(error)));return false;}
 records.sort((a,b)=>Number(a.index)-Number(b.index));
 const issues=[];
 if(!records.length)issues.push("aucun morceau retrouvé");
 const indexes=records.map(item=>Number(item.index));
 if(records.some(item=>!Number.isInteger(Number(item.index))||Number(item.index)<0))issues.push("index non entier ou négatif");
 else{
  if(new Set(indexes).size!==indexes.length)issues.push("index dupliqué");
  if(indexes.some((value,index)=>value!==index))issues.push("index manquant ou séquence non continue");
 }
 if(records.some(item=>!(item.blob instanceof Blob)||item.blob.size<=0||item.blob.size>1024*1024))issues.push("morceau absent, vide ou supérieur à 1 Mio");
 if(records.length>1&&records.slice(0,-1).some(item=>!(item.blob instanceof Blob)||item.blob.size!==1024*1024))issues.push("un morceau intermédiaire n’a pas la taille attendue de 1 Mio");
 const total=records.reduce((sum,item)=>sum+(item.blob instanceof Blob?item.blob.size:0),0);
 if(records.length!==Number(known.chunks)||total!==Number(known.bytes)||JSON.stringify(indexes)!==JSON.stringify(known.indexes||[]))issues.push("le groupe a changé depuis le dernier diagnostic ; actualise le rapport");
 if(issues.length){toast("Export refusé : "+issues.join(" · ")+". Aucune donnée n’a été modifiée.");return false;}
 if(!confirm("Exporter "+records.length+" morceaux ("+formatBytes(total)+") en un fichier binaire de récupération ? Attention : sans métadonnées d’origine, il est impossible de certifier que le fichier est complet ou de connaître son format. Aucun morceau ne sera supprimé."))return false;
 const blob=new Blob(records.map(item=>item.blob),{type:"application/octet-stream"});
 const safeRole=String(role).replace(/[^a-zA-Z0-9_-]+/g,"-").slice(0,40)||"fichier";
 const safeJob=String(jobId).replace(/[^a-zA-Z0-9_-]+/g,"-");
 const binaryName="wukong-recuperation-"+safeJob+"-"+safeRole+".unknown-completeness.bin";
 let fingerprint=null;try{fingerprint=await fingerprintBlobInChunks(blob);}catch(error){console.warn("Empreinte du fichier de récupération indisponible ; le manifeste sera créé sans empreinte.",error);}
 const manifest={schema:"wukong-orphan-recovery-manifest-v1",createdAt:new Date().toISOString(),source:{jobId:String(jobId),role:String(role)},recoveryFile:binaryName,contentType:"application/octet-stream",completeness:"unknown",chunkCount:records.length,totalBytes:total,chunkIndexes:records.map(item=>Number(item.index)),chunkSizes:records.map(item=>Number(item.blob.size)),fingerprintAlgorithm:fingerprint?"sha256-chunked-v1":null,fingerprint:fingerprint||null,notes:["Export binaire reconstitué depuis des morceaux IndexedDB orphelins.","Les métadonnées d’origine du fichier ne sont pas disponibles.","La complétude et le format du document source ne sont pas garantis.","Ce manifeste documente la copie exportée ; il ne permet pas à lui seul de restaurer les morceaux dans l’application."]};
 downloadBlob(blob,binaryName);
 downloadBlob(new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}),"wukong-recuperation-"+safeJob+"-"+safeRole+".manifest.json");
 toast("Copie binaire et manifeste téléchargés. Les morceaux d’origine restent dans le stockage local.");
 return true;
}
async function findPendingJobsMissingReports(){
 const [jobs,last]=await Promise.all([allJobs(),Promise.resolve(loadLastBatchImportReport())]),history=loadBatchImportHistory(),known=new Set([...(last?[last]:[]),...history].filter(Boolean).map(report=>String(report.batchId||''))),groups=new Map();
 for(const job of jobs.filter(item=>!item.imported&&!item.preparationOnly&&item.batchId&&item.state!=='retired'&&item.state!=='deleted')){const batchId=String(job.batchId);if(known.has(batchId))continue;if(!groups.has(batchId))groups.set(batchId,{batchId,jobs:[],createdAt:job.createdAt||job.updatedAt||0,input:job.batchInputCounts||{}});groups.get(batchId).jobs.push(job);}
 return [...groups.values()].sort((x,y)=>y.createdAt-x.createdAt);
}

function buildBatchDiagnosticExport({batchId,jobs=[],report=null,generatedAt=new Date().toISOString()}={}){
 const safeDiagnosticError=value=>{
  if(value===null||value===undefined||value==="")return null;
  return String(value)
   .replace(/AIza[0-9A-Za-z_-]{20,}/g,"[CLÉ API MASQUÉE]")
   .replace(/(api[_-]?key\s*[:=]\s*)[^\s,;]+/ig,"$1[MASQUÉ]")
   .replace(/(Bearer\s+)[A-Za-z0-9._-]+/ig,"$1[MASQUÉ]")
   .slice(0,600);
 };

 const safeMeta=(meta,role,sourceId=null)=>{
  if(!meta||typeof meta!=="object")return null;
  const out={role,sourceId:sourceId??meta.sourceId??null};
  for(const key of ["name","type","size","fingerprint","expectedChunks","chunkCount","chunks","expectedBytes","actualBytes","storageId","id","webkitRelativePath"]){
   const value=meta[key];
   if(value===null||["string","number","boolean"].includes(typeof value))out[key]=value??null;
  }
  return out;
 };
 const tasks=jobs.map(job=>{
  const refs=[];
  for(const role of ["video","pdf","descriptor"])if(job[role])refs.push(safeMeta(job[role],role));
  for(const [index,meta] of (Array.isArray(job.pdfs)?job.pdfs:[]).entries())if(meta)refs.push(safeMeta(meta,"pdfs",meta.sourceId||null)&&{...safeMeta(meta,"pdfs",meta.sourceId||null),index});
  for(const [index,item] of (Array.isArray(job.pdfCandidates)?job.pdfCandidates:[]).entries()){
   const meta=item?.meta||item;
   if(meta)refs.push(safeMeta(meta,"pdfCandidates",meta.sourceId||null)&&{...safeMeta(meta,"pdfCandidates",meta.sourceId||null),index,candidateStatus:item?.status??null});
  }
  return {
   id:job.id??null,batchId:job.batchId??null,kind:job.kind??null,state:job.state??null,
   imported:!!job.imported,preparationOnly:!!job.preparationOnly,activationState:job.activationState??null,
   createdAt:job.createdAt??null,updatedAt:job.updatedAt??null,sourceIds:Array.isArray(job.sourceIds)?job.sourceIds.filter(value=>value!==null&&value!==undefined&&String(value).trim()!=="").map(value=>String(value)):[],
   geminiStatus:job.geminiAnalysisStatus??null,importResultStatus:job.importResultStatus??null,
   errors:{gemini:safeDiagnosticError(job.geminiAnalysisError),import:safeDiagnosticError(job.lastError),pdf:safeDiagnosticError(job.pdfError)},
   quotaLimited:/\b429\b|quota|rate.?limit|resource_exhausted/i.test(String(job.geminiAnalysisError||"")),
   batchInputCounts:job.batchInputCounts&&typeof job.batchInputCounts==="object"?{...job.batchInputCounts}:null,
   association:{
    pdfAmbiguous:!!job.pdfAmbiguous,textAmbiguous:!!job.textAmbiguous,
    pdfNeedsConfirmation:!!job.pdfNeedsConfirmation,textNeedsConfirmation:!!job.textNeedsConfirmation,
    pdfMatchMethod:job.pdfMatchMethod??null,textMatchMethod:job.textMatchMethod??null,
    pdfMatchScore:Number.isFinite(Number(job.pdfMatchScore))?Number(job.pdfMatchScore):null,
    textMatchScore:Number.isFinite(Number(job.textMatchScore))?Number(job.textMatchScore):null,
    pdfCandidates:(Array.isArray(job.pdfCandidates)?job.pdfCandidates:[]).map((item,index)=>({index,name:item?.name??item?.meta?.name??null,size:item?.size??item?.meta?.size??null,sourceId:item?.sourceId??item?.meta?.sourceId??null,role:item?.role??item?.meta?.role??null,webkitRelativePath:item?.meta?.webkitRelativePath??item?.webkitRelativePath??null})),
    textCandidates:(Array.isArray(job.textCandidates)?job.textCandidates:Array.isArray(job.descriptorCandidates)?job.descriptorCandidates:[]).map((item,index)=>({index,name:item?.name??item?.meta?.name??null,size:item?.size??item?.meta?.size??null,sourceId:item?.sourceId??item?.meta?.sourceId??null,role:item?.role??item?.meta?.role??null})),
    archiveName:job.archiveName??null,
    sourcePathsAvailable:[job.video,job.pdf,job.descriptor,...(Array.isArray(job.pdfs)?job.pdfs:[]),...(Array.isArray(job.pdfCandidates)?job.pdfCandidates.map(item=>item?.meta||item):[]),...(Array.isArray(job.textCandidates)?job.textCandidates.map(item=>item?.meta||item):[]),...(Array.isArray(job.descriptorCandidates)?job.descriptorCandidates.map(item=>item?.meta||item):[]),...(Array.isArray(job.cleanupMetas)?job.cleanupMetas:[]),...(Array.isArray(job.repairHistory)?job.repairHistory.flatMap(entry=>(Array.isArray(entry?.changes)?entry.changes:[]).flatMap(change=>[change?.oldMeta,change?.newMeta])):[])].filter(meta=>typeof meta?.webkitRelativePath==="string"&&meta.webkitRelativePath.trim()).length,
    sourcePathEntries:[{meta:job.video,role:"video"},{meta:job.pdf,role:"pdf"},{meta:job.descriptor,role:"descriptor"},...(Array.isArray(job.pdfs)?job.pdfs.map(meta=>({meta,role:"pdfs"})):[]),...(Array.isArray(job.pdfCandidates)?job.pdfCandidates.map(item=>({meta:item?.meta||item,role:"pdfCandidates"})):[]),...(Array.isArray(job.textCandidates)?job.textCandidates.map(item=>({meta:item?.meta||item,role:"textCandidates"})):[]),...(Array.isArray(job.descriptorCandidates)?job.descriptorCandidates.map(item=>({meta:item?.meta||item,role:"descriptorCandidates"})):[]),...(Array.isArray(job.cleanupMetas)?job.cleanupMetas.map(meta=>({meta,role:"cleanupMetas"})):[]),...(Array.isArray(job.repairHistory)?job.repairHistory.flatMap(entry=>(Array.isArray(entry?.changes)?entry.changes:[]).flatMap(change=>[{meta:change?.oldMeta,role:"repair-old"},{meta:change?.newMeta,role:"repair-new"}])):[])].filter(item=>typeof item.meta?.webkitRelativePath==="string"&&item.meta.webkitRelativePath.trim()).map(item=>({role:item.role,name:item.meta.name??null,relativePath:item.meta.webkitRelativePath,archiveName:item.meta.archiveName??job.archiveName??null}))
   },
   media:refs
  };
 });
 const sourceTasks=new Map(),fingerprints=new Map(),mediaNames=new Map();
 for(const task of tasks){
  for(const sourceId of task.sourceIds){
   if(!sourceTasks.has(sourceId))sourceTasks.set(sourceId,[]);
   sourceTasks.get(sourceId).push(task.id);
  }
  for(const media of task.media){
   if(media.fingerprint){if(!fingerprints.has(media.fingerprint))fingerprints.set(media.fingerprint,[]);fingerprints.get(media.fingerprint).push({taskId:task.id,role:media.role,name:media.name||null,size:media.size??null});}
   if(media.name){const key=String(media.name).toLowerCase()+"|"+String(media.size??"");if(!mediaNames.has(key))mediaNames.set(key,[]);mediaNames.get(key).push({taskId:task.id,role:media.role,name:media.name,size:media.size??null});}
  }
 }
 const overlaps=[];
 const taskIds=[...sourceTasks.entries()];
 for(let i=0;i<taskIds.length;i++)for(let j=i+1;j<taskIds.length;j++){
  const [sourceId,ids]=taskIds[i],[otherSourceId,otherIds]=taskIds[j];
  const shared=[...new Set(ids)].filter(id=>otherIds.includes(id));
  if(shared.length)overlaps.push({sourceIds:[sourceId,otherSourceId],taskIds:shared});
 }
 const sourceRows=(Array.isArray(report?.manifest)?report.manifest:[]).map(source=>({
  id:source.id??null,name:source.name??null,type:source.type??null,size:source.size??null,kind:source.kind??null,relativePath:source.relativePath??source.webkitRelativePath??null,archiveName:source.archiveName??null,
  status:source.status??null,result:source.result??null,queueItemId:source.queueItemId??null,
  queueItemIds:Array.isArray(source.queueItemIds)?source.queueItemIds.map(String):[],
  candidateQueueItemIds:Array.isArray(source.candidateQueueItemIds)?source.candidateQueueItemIds.map(String):[],
  fingerprint:source.fingerprint??null,identityNeedsReview:!!source.identityNeedsReview
 }));
 const results=(Array.isArray(report?.results)?report.results:[]).map(item=>({
  id:item.id??null,status:item.status??null,file:item.file??null,analyzed:!!item.analyzed,
  techniqueId:item.techniqueId??null,recoveredAfterInterruption:!!item.recoveredAfterInterruption,
  statusNeedsReview:!!item.statusNeedsReview
 }));
 const input=report?.input&&typeof report.input==="object"?{...report.input}:(jobs[0]?.batchInputCounts?{...jobs[0].batchInputCounts}:null);
 const expectedTasks=input?.queueItems==null?null:Number(input.queueItems);
 const expectedSources=input?.extracted==null?null:Number(input.extracted);
 return {
  application:"Wukong",diagnosticType:"batch-structure-no-media",schemaVersion:1,generatedAt,batchId:String(batchId),
  privacy:{containsMediaBytes:false,containsMediaContent:false,containsApiKeys:false,readOnly:true},
  counts:{tasks:tasks.length,uniqueTaskIds:new Set(tasks.map(task=>String(task.id??""))).size,expectedTasks,
   geminiErrors:tasks.filter(task=>task.geminiStatus==="error").length,geminiQuotaErrors:tasks.filter(task=>task.quotaLimited).length,
   ambiguousPdfTasks:tasks.filter(task=>task.association.pdfAmbiguous).length,
   ambiguousTextTasks:tasks.filter(task=>task.association.textAmbiguous).length,
   pdfNeedsConfirmationTasks:tasks.filter(task=>task.association.pdfNeedsConfirmation).length,
   textNeedsConfirmationTasks:tasks.filter(task=>task.association.textNeedsConfirmation).length,
   pdfCandidateFiles:tasks.reduce((sum,task)=>sum+task.association.pdfCandidates.length,0),
   textCandidateFiles:tasks.reduce((sum,task)=>sum+task.association.textCandidates.length,0),
   sourceIds:sourceTasks.size,expectedSources,manifestSources:sourceRows.length,results:results.length,
   taskCountDelta:expectedTasks==null?null:tasks.length-expectedTasks,
   sourceCountDelta:expectedSources==null?null:sourceTasks.size-expectedSources},
  report:report?{createdAt:report.createdAt??null,updatedAt:report.updatedAt??null,recoveredReport:!!report.recoveredReport,
   recoveryKind:report.recoveryKind??null,sourceIdentityNeedsReview:!!report.sourceIdentityNeedsReview,input}:null,
  tasks,sourceRows,results,
  sourceTaskFrequency:[...sourceTasks.entries()].map(([sourceId,taskIds])=>({sourceId,taskIds:[...new Set(taskIds)],taskCount:new Set(taskIds).size})),
  sharedSourceTaskGroups:overlaps,
  repeatedMediaFingerprints:[...fingerprints.entries()].filter(([,items])=>items.length>1).map(([fingerprint,items])=>({fingerprint,items})),
  repeatedMediaNameAndSize:[...mediaNames.entries()].filter(([,items])=>items.length>1).map(([key,items])=>({key,items})),
  notes:["Export structurel uniquement : aucun Blob, octet, contenu PDF/vidéo, clé API ou donnée de bibliothèque n’est inclus.",
   "Les répétitions et chevauchements sont signalés sans fusion ni suppression automatique.",
   "Les métadonnées absentes restent nulles ; aucune identité de source n’est inventée."]
 };
}

function buildBatchStorageIntegrityDiagnostic({batchId,jobs=[],checks=[],unreferencedChunkGroups=[],unverifiableMetadata=[],generatedAt=new Date().toISOString()}={}){
 const checkMap=new Map(checks.map(item=>[String(item.key),item]));
 const media=[],tasks=[],mediaKeys=new Set();
 const add=(job,meta,role,index=null)=>{
  if(!meta||typeof meta!=="object")return;
  const jobId=String(meta.jobId||job.id||""),storageRole=String(meta.role||role||"");
  const key=jobId+"|"+storageRole,check=checkMap.get(key)||null;
  if(mediaKeys.has(key))return;mediaKeys.add(key);
  media.push({taskId:String(job.id||""),role,index,name:meta.name??null,size:Number(meta.size||0),storageJobId:jobId,storageRole,expectedChunks:check?.expectedChunks??null,actualChunks:check?.actualChunks??null,expectedBytes:check?.expectedBytes??Number(meta.size||0),actualBytes:check?.actualBytes??null,integrity:check?.status||"non-verifie",metadataConflict:!!check?.metadataConflict,owners:check?.owners||[],error:check?.error||null});
 };
 for(const job of jobs){
  for(const role of ["video","pdf","descriptor"])if(job[role])add(job,job[role],role);
  for(const [index,meta] of (Array.isArray(job.pdfs)?job.pdfs:[]).entries())add(job,meta,"pdfs",index);
  for(const [index,item] of (Array.isArray(job.pdfCandidates)?job.pdfCandidates:[]).entries())add(job,item?.meta||item,"pdfCandidates",index);
  for(const [index,meta] of (Array.isArray(job.cleanupMetas)?job.cleanupMetas:[]).entries())add(job,meta,"cleanupMetas",index);
  for(const [historyIndex,entry] of (Array.isArray(job.repairHistory)?job.repairHistory:[]).entries())for(const [changeIndex,change] of (Array.isArray(entry?.changes)?entry.changes:[]).entries()){add(job,change?.oldMeta,"repair-old",historyIndex+":"+changeIndex);add(job,change?.newMeta,"repair-new",historyIndex+":"+changeIndex);}
  const pdf=job.pdf||(Array.isArray(job.pdfs)?job.pdfs[0]:null),video=job.video||null;
  tasks.push({id:String(job.id||""),kind:job.kind||null,sourceIds:Array.isArray(job.sourceIds)?job.sourceIds.map(String):[],videoName:video?.name||null,pdfName:pdf?.name||null,videoPdfSameBaseName:!!(video&&pdf&&batchStem(video.name)===batchStem(pdf.name)),orphanPdf:job.kind==="orphan-pdf",imported:!!job.imported,geminiStatus:job.geminiAnalysisStatus||null});
 }
 const taskIds=tasks.map(item=>item.id),exactPairs=tasks.filter(item=>item.videoName&&item.pdfName&&item.videoPdfSameBaseName).length,paired=tasks.filter(item=>item.videoName&&item.pdfName).length;
 const failed=media.filter(item=>item.integrity==="erreur").length,missing=media.filter(item=>item.integrity!=="ok"&&item.integrity!=="erreur").length;
 return {application:"Wukong",diagnosticType:"batch-storage-integrity-no-media",schemaVersion:2,generatedAt,batchId:String(batchId),
  privacy:{containsMediaBytes:false,containsMediaContent:false,containsApiKeys:false,readOnly:true},
  counts:{tasks:tasks.length,uniqueTaskIds:new Set(taskIds).size,duplicateTaskIds:taskIds.length-new Set(taskIds).size,media:media.length,verifiedMedia:media.filter(item=>item.integrity==="ok").length,failedMedia:failed,unverifiedMedia:missing,metadataConflictMedia:media.filter(item=>item.metadataConflict).length,unverifiableMetadata:unverifiableMetadata.length,unreferencedChunkGroups:unreferencedChunkGroups.length,unreferencedChunkRecords:unreferencedChunkGroups.reduce((sum,item)=>sum+item.chunkCount,0),videoTasks:tasks.filter(item=>item.videoName).length,orphanPdfTasks:tasks.filter(item=>item.orphanPdf).length,videoPdfPairs:paired,exactBaseNamePairs:exactPairs,mismatchedBaseNamePairs:paired-exactPairs,tasksWithoutSourceIds:tasks.filter(item=>!item.sourceIds.length).length,allMediaVerified:media.length>0&&failed===0&&missing===0&&unverifiableMetadata.length===0&&unreferencedChunkGroups.length===0&&taskIds.length===new Set(taskIds).size,storageFullyAccounted:media.length>0&&failed===0&&missing===0&&unverifiableMetadata.length===0&&unreferencedChunkGroups.length===0&&taskIds.length===new Set(taskIds).size,unreferencedChunkBytes:unreferencedChunkGroups.reduce((sum,item)=>sum+Number(item.bytes||0),0)},
  tasks,media,unverifiableMetadata,unreferencedChunkGroups,checks
 };
}
async function exportBatchStorageIntegrityDiagnostic(batchId){
 const jobs=(await allJobs()).filter(job=>String(job.batchId)===String(batchId)&&job.state!=="deleted");
 if(!jobs.length){toast("Aucune tâche de ce lot n’est disponible pour vérifier les médias.");return false;}
 const refs=new Map(),unverifiableMetadata=[],jobIds=new Set(jobs.map(job=>String(job.id||"")));
 const add=(job,meta,role,index=null)=>{
  if(!meta||typeof meta!=="object")return;
  const jobId=String(meta.jobId||job.id||""),storageRole=String(meta.role||role||"");
  if(jobId)jobIds.add(jobId);
  if(!jobId||!storageRole){unverifiableMetadata.push({taskId:String(job.id||""),role,index,name:meta.name||null,size:Number(meta.size||0),reason:"Identifiant de stockage ou rôle absent"});return;}
  const key=jobId+"|"+storageRole,entry=refs.get(key)||{meta,owners:[],conflict:false};
  const signature=value=>JSON.stringify({name:String(value.name||""),size:Number(value.size||0),jobId:String(value.jobId||job.id||""),role:String(value.role||role||"")});
  if(signature(entry.meta)!==signature(meta))entry.conflict=true;
  entry.owners.push({taskId:String(job.id||""),role,index,name:meta.name||null});
  refs.set(key,entry);
 };
 for(const job of jobs){
  for(const role of ["video","pdf","descriptor"])add(job,job[role],role);
  for(const [index,meta] of (Array.isArray(job.pdfs)?job.pdfs:[]).entries())add(job,meta,"pdfs",index);
  for(const [index,item] of (Array.isArray(job.pdfCandidates)?job.pdfCandidates:[]).entries())add(job,item?.meta||item,"pdfCandidates",index);
  for(const [index,meta] of (Array.isArray(job.cleanupMetas)?job.cleanupMetas:[]).entries())add(job,meta,"cleanupMetas",index);
  for(const [historyIndex,entry] of (Array.isArray(job.repairHistory)?job.repairHistory:[]).entries())for(const [changeIndex,change] of (Array.isArray(entry?.changes)?entry.changes:[]).entries()){add(job,change?.oldMeta,"repair-old",historyIndex+":"+changeIndex);add(job,change?.newMeta,"repair-new",historyIndex+":"+changeIndex);}
 }
 const records=await committedStoreRequest(CHUNK_STORE,"readonly",store=>store.getAll());
 const recordsByKey=new Map();
 for(const record of records){
  const jobId=String(record.jobId||"");
  if(!jobIds.has(jobId))continue;
  const key=jobId+"|"+String(record.role||"");
  if(!recordsByKey.has(key))recordsByKey.set(key,[]);
  recordsByKey.get(key).push(record);
 }
 const checks=[];let index=0;
 for(const [key,entry] of refs){
  index++;const meta=entry.meta,group=recordsByKey.get(key)||[];
  if($("#batchProgress"))$("#batchProgress").textContent="Vérification des médias locaux "+index+"/"+refs.size+" · "+(meta.name||"fichier");
  const integrity=calculateChunkPersistenceIntegrity(meta,group);
  checks.push({key,status:entry.conflict||!integrity.ok?"erreur":"ok",expectedChunks:integrity.expectedCount,actualChunks:integrity.actualCount,expectedBytes:integrity.expectedBytes,actualBytes:integrity.actualBytes,metadataConflict:entry.conflict,owners:entry.owners,error:entry.conflict?"Plusieurs références incompatibles pointent vers le même stockage.":integrity.ok?null:"Nombre, index ou taille des morceaux incohérent."});
 }
 const unreferencedChunkGroups=[...recordsByKey.entries()].filter(([key])=>!refs.has(key)).map(([key,items])=>({key,chunkCount:items.length,bytes:items.reduce((sum,item)=>sum+Number(item.blob?.size||0),0)}));
 const payload=buildBatchStorageIntegrityDiagnostic({batchId,jobs,checks,unreferencedChunkGroups,unverifiableMetadata});
 const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});
 const safeBatch=String(batchId).replace(/[^a-z0-9_-]/gi,"-").slice(0,60)||"lot";
 downloadBlob(blob,"wukong-integrite-medias-"+safeBatch+"-"+new Date().toISOString().slice(0,10)+".json");
 if($("#batchProgress"))$("#batchProgress").textContent="Vérification terminée : "+payload.counts.verifiedMedia+"/"+payload.counts.media+" médias intègres · "+payload.counts.failedMedia+" erreur(s) · "+unreferencedChunkGroups.length+" groupe(s) de morceaux sans référence. Aucun média n’a été modifié.";
 toast("Diagnostic d’intégrité exporté sans modifier les médias.");
 return payload;
}
async function exportBatchStructureDiagnostic(batchId){
 const jobs=(await allJobs()).filter(job=>String(job.batchId)===String(batchId)&&job.state!=="deleted");
 if(!jobs.length){toast("Aucune tâche de ce lot n’est disponible pour le diagnostic.");return false;}
 const reports=[loadLastBatchImportReport(),...loadBatchImportHistory()].filter(Boolean);
 const report=findBatchImportReport(batchId,reports);
 const payload=buildBatchDiagnosticExport({batchId,jobs,report});
 const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});
 const safeBatch=String(batchId).replace(/[^a-z0-9_-]/gi,"-").slice(0,60)||"lot";
 downloadBlob(blob,"wukong-diagnostic-lot-"+safeBatch+"-"+new Date().toISOString().slice(0,10)+".json");
 toast("Diagnostic du lot exporté. Les médias et les données de la bibliothèque n’ont pas été modifiés.");
 return true;
}

async function rebuildPendingBatchReport(batchId){
 const jobs=(await allJobs()).filter(job=>!job.imported&&!job.preparationOnly&&String(job.batchId)===String(batchId)&&job.state!=='retired'&&job.state!=='deleted');
 if(!jobs.length){toast('Aucun travail actif récupérable.');return false;}
 const counts=jobs.map(job=>job.batchInputCounts||{}),base=counts[0]||{},countKeys=['extracted','videos','pdfs','texts','queueItems'];
 const same=counts.every(item=>countKeys.every(key=>Number(item[key]??-1)===Number(base[key]??-1)));
 if(!same||!Number.isInteger(Number(base.extracted))||!Number.isInteger(Number(base.queueItems))||jobs.length!==Number(base.queueItems)){
  toast('Reconstruction bloquée : '+jobs.length+' tâche(s) conservée(s), '+Number(base.queueItems||0)+' annoncée(s). Aucun élément n’a été modifié.');return false;
 }
 const taskIds=new Set(),sources=new Map();
 for(const job of jobs){
  const taskId=String(job.id||'');
  if(!taskId||taskIds.has(taskId)||!Array.isArray(job.sourceIds)||!job.sourceIds.length){toast('Reconstruction bloquée : identifiant de tâche ou provenance source manquant. Aucun élément n’a été modifié.');return false;}
  taskIds.add(taskId);
  const sourceIds=[...new Set(job.sourceIds.map(value=>String(value||'')).filter(Boolean))];
  if(sourceIds.length!==job.sourceIds.length){toast('Reconstruction bloquée : identifiants de source vides ou répétés.');return false;}
  for(const sourceId of sourceIds){
   if(!sources.has(sourceId))sources.set(sourceId,{id:sourceId,name:'Source locale à identifier',type:'',size:0,kind:'source-non-identifiee',queueItemId:taskId,queueItemIds:[taskId],associations:[{queueItemId:taskId,role:'source-non-identifiee'}],candidateQueueItemIds:[],status:'needs-review',result:null,recoveredFromLocalMarker:true,identityNeedsReview:true});
   else{
    const source=sources.get(sourceId);
    if(!source.queueItemIds.includes(taskId)){source.queueItemIds.push(taskId);source.associations.push({queueItemId:taskId,role:'source-non-identifiee'});}
   }
  }
 }
 if(sources.size!==Number(base.extracted)){
  toast('Reconstruction bloquée : '+sources.size+' identifiant(s) source distinct(s) pour '+base.extracted+' annoncé(s). Aucun élément n’a été modifié.');return false;
 }
 const report={batchId:String(batchId),input:{...base,queueItems:jobs.length},manifest:[...sources.values()],results:[],createdAt:Math.min(...jobs.map(job=>job.createdAt||Date.now())),updatedAt:Date.now(),recoveredReport:true,recoveredFromLocalMarkers:true,recoveryKind:'pending-queue-markers',recoveryNeedsReview:true,sourceIdentityNeedsReview:true};
 const integrity=calculateBatchIntegrity({report,batchJobs:jobs,results:[],reportPersistenceOk:true});
 if(integrity.integrityStatus!=='cohérent'){toast('Reconstruction bloquée : manifeste et tâches non concordants. Aucun élément n’a été modifié.');return false;}
 if(!persistBatchImportReport(report)){toast('Sauvegarde impossible ; les médias et les tâches sont conservés.');return false;}
 toast('Bilan technique reconstruit. Les identités des sources restent à vérifier ; relance le précontrôle avant toute réanalyse.');await renderImportDiagnostics();return true;
}
async function findImportedJobsMissingReports(){
 const [jobs,last]=await Promise.all([allJobs(),Promise.resolve(loadLastBatchImportReport())]),history=loadBatchImportHistory(),reports=[...(last?[last]:[]),...history],known=new Map();
 // Les bilans sont des instantanés append-only : conserver l’union des résultats
 // évite qu’un ancien élément d’historique masque un résultat plus récent du même lot.
 for(const report of reports){
  if(!report?.batchId)continue;
  const batchId=String(report.batchId),ids=known.get(batchId)||new Set();
  for(const item of Array.isArray(report.results)?report.results:[])if(item?.id!==null&&item?.id!==undefined&&String(item.id)!=="")ids.add(String(item.id));
  known.set(batchId,ids);
 }
 const groups=new Map();
 for(const job of jobs.filter(item=>item.imported&&item.batchId)){
  const batchId=String(job.batchId),ids=known.get(batchId),hasResult=ids?.has(String(job.id));
  if(hasResult)continue;
  if(!groups.has(batchId))groups.set(batchId,{batchId,jobs:[],createdAt:job.createdAt||job.updatedAt||0,input:job.batchInputCounts||{}});
  groups.get(batchId).jobs.push(job);
 }
 return [...groups.values()].sort((a,b)=>b.createdAt-a.createdAt);
}
async function rebuildImportedBatchReport(batchId){
 const jobs=(await allJobs()).filter(job=>job.imported&&String(job.batchId)===String(batchId));
 if(!jobs.length){toast("Aucun marqueur d’import récupérable pour ce lot.");return;}
 const history=loadBatchImportHistory(),last=loadLastBatchImportReport(),existing=[last,...history].filter(report=>report&&String(report.batchId)===String(batchId)).sort((a,b)=>(b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0))[0];
 const report=existing?{...existing,results:[...(existing.results||[])],manifest:[...(existing.manifest||[])]}:{batchId:String(batchId),input:{...(jobs[0].batchInputCounts||{}),queueItems:jobs[0].batchInputCounts?.queueItems??jobs.length},manifest:[],results:[],createdAt:jobs[0].createdAt||Date.now(),recoveredReport:true};
 const bySource=new Map(report.manifest.map(file=>[String(file.id),file]));
 for(const job of jobs){
  if(report.results.some(item=>String(item.id)===String(job.id)))continue;
  const knownStatus=["saved","duplicate","review","error"].includes(job.importResultStatus),status=knownStatus?job.importResultStatus:"review";
  const entry={id:job.id,file:job.video?.name||job.pdf?.name||job.descriptor?.name||"Élément sans nom",status,label:job.importResultLabel||(knownStatus?"Résultat reconstitué depuis le marqueur local":"Statut d’origine inconnu : validation manuelle requise"),analyzed:job.geminiAnalysisStatus==="done",at:job.updatedAt||job.createdAt||Date.now(),techniqueId:job.importedTechniqueId||job.attachedTo||null,recoveredFromLocalMarker:true,statusNeedsReview:!knownStatus};
  report.results.push(entry);
  for(const sourceId of (Array.isArray(job.sourceIds)?job.sourceIds:[]).filter(value=>value!==null&&value!==undefined&&String(value).trim()!=="")){
   const key=String(sourceId);let source=bySource.get(key);
   if(!source){source={id:key,name:entry.file,type:"",size:0,kind:job.video?"video":job.pdf?"pdf":"autre",queueItemId:job.id,queueItemIds:[job.id],associations:[{queueItemId:job.id,role:job.video?"video":job.pdf?"pdf":"shared-source"}],candidateQueueItemIds:[],status:"associated",result:null,recoveredFromLocalMarker:true};report.manifest.push(source);bySource.set(key,source);}
   else{source.queueItemIds=[...new Set([...(source.queueItemIds||[]),job.id])];source.queueItemId=source.queueItemIds[0];source.associations=[...(source.associations||[]),{queueItemId:job.id,role:"shared-source"}];}
   source.result=status;source.resultLabel=entry.label;
  }
 }
 const missingSourceJobs=jobs.filter(job=>!Array.isArray(job.sourceIds)||!job.sourceIds.some(value=>value!==null&&value!==undefined&&String(value).trim()!==""));
 if(missingSourceJobs.length){
  report.sourceIdentityNeedsReview=true;
  report.sourceIdentityReview={...(report.sourceIdentityReview||{}),missingTaskCount:missingSourceJobs.length,missingTaskIds:missingSourceJobs.map(job=>String(job.id)),reason:"Des marqueurs d’import ne contiennent aucun identifiant de fichier source. Le manifeste d’origine ne peut pas être reconstitué de façon fiable."};
 }
 report.updatedAt=Date.now();report.recoveredFromLocalMarkers=true;
 if(!persistBatchImportReport(report)){toast("Le bilan n’a pas pu être sauvegardé. Les marqueurs locaux sont conservés.");return;}
 toast("Bilan reconstitué à partir de "+jobs.length+" marqueur(s). Aucun média n’a été supprimé ni réimporté.");
 await reconcileLastBatchImport();await renderImportDiagnostics();
}
function findBatchImportReport(batchId,reports=[]){
 const candidates=(Array.isArray(reports)?reports:[reports]).filter(report=>report&&String(report.batchId)===String(batchId));
 return candidates.sort((a,b)=>(b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0))[0]||null;
}
function summarizeStagingBatchRecovery(jobs,reports=[]){
 const reportList=Array.isArray(reports)?reports:[reports],groups=new Map();
 for(const job of jobs.filter(item=>item.preparationOnly&&item.activationState==="staging")){
  const key=String(job.batchId||"sans-identifiant");
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(job);
 }
 return [...groups.entries()].map(([batchId,items])=>{
  const report=findBatchImportReport(batchId,reportList),manifest=Array.isArray(report?.manifest)?report.manifest:[];
  const expectedSources=Number(report?.input?.extracted||0),expectedTasks=Number(report?.input?.queueItems||0);
  const sourceIds=manifest.map(item=>String(item.id||"")).filter(Boolean),taskIds=items.map(item=>String(item.id));
  const linkedTasks=new Set(manifest.flatMap(item=>[...(item.queueItemIds||[]),...(item.candidateQueueItemIds||[]),item.queueItemId].filter(value=>value!==null&&value!==undefined&&String(value)!=="").map(String)));
  const linkedSources=new Set(items.flatMap(item=>[...(item.sourceIds||[]),...(item.pdfCandidates||[]).map(candidate=>candidate.sourceId)].filter(Boolean).map(String)));
  const manifestComplete=!!report&&expectedSources>0&&manifest.length===expectedSources&&sourceIds.length===manifest.length&&new Set(sourceIds).size===sourceIds.length;
  const tasksComplete=manifestComplete&&expectedTasks>0&&items.length===expectedTasks&&new Set(taskIds).size===taskIds.length&&taskIds.every(id=>linkedTasks.has(id))&&[...linkedTasks].every(id=>taskIds.includes(id))&&linkedTasks.size===expectedTasks;
  const unknownLinkedSources=[...linkedSources].filter(id=>!sourceIds.includes(id));
  const unlinkedManifestSources=manifest.filter(source=>!linkedSources.has(String(source.id))&&!(source.status==="unassigned"&&["autre","descriptif"].includes(source.kind)));
  const sourcesComplete=manifestComplete&&unknownLinkedSources.length===0&&unlinkedManifestSources.length===0;
  return {batchId,items:items.length,expectedTasks,manifestSources:manifest.length,expectedSources,manifestFound:!!report,manifestComplete,tasksComplete,sourcesComplete,unknownLinkedSources:unknownLinkedSources.length,unlinkedManifestSources:unlinkedManifestSources.length,structurallyRecoverable:tasksComplete&&sourcesComplete,activationAllowed:false};
 });
}


async function recoverStagingBatch(batchId){
 if(batchAnalysisRunning){toast("Mets d’abord l’analyse Gemini en pause.");return;}
 const all=await allJobs(),jobs=all.filter(job=>job.preparationOnly&&job.activationState==="staging"&&String(job.batchId)===String(batchId));
 const reports=[loadLastBatchImportReport(),...loadBatchImportHistory()],report=findBatchImportReport(batchId,reports);
 const summary=summarizeStagingBatchRecovery(all,reports).find(item=>item.batchId===String(batchId));
 if(!jobs.length||!report||!summary?.structurallyRecoverable){toast("Récupération bloquée : manifeste, sources ou tâches incomplets. Réimporte l’archive ZIP complète ; les données conservées ne sont pas supprimées.");return;}
 const competing=all.filter(job=>!job.preparationOnly&&!job.imported&&job.state!=="retired"&&job.state!=="deleted");
 if(competing.length){toast("Une file active contient encore "+competing.length+" élément(s). Termine ou conserve cette file avant de récupérer ce lot, afin de ne pas mélanger deux imports.");return;}
 const reportTaskIds=new Set(report.manifest.flatMap(source=>[...(source.queueItemIds||[]),...(source.candidateQueueItemIds||[]),source.queueItemId].filter(Boolean).map(String)));
 const jobIds=new Set(jobs.map(job=>String(job.id)));
 if(reportTaskIds.size!==jobs.length||[...reportTaskIds].some(id=>!jobIds.has(id))){toast("Les identifiants du manifeste ne correspondent pas exactement aux tâches sauvegardées. Aucun élément n’a été activé.");return;}
 const verified=[],failures=[];
 $("#batchProgress").textContent="Contrôle complet du lot "+batchId+" : vérification des médias conservés…";
 for(let index=0;index<jobs.length;index++){
  const job=jobs[index],metas=[job.video,job.pdf,job.descriptor,...(job.pdfs||[]),...(job.pdfCandidates||[]).map(item=>item.meta)].filter(Boolean),seen=new Set();
  try{
   if(job.kind==="orphan-pdf"?!job.pdf:!job.video)throw new Error("Source principale absente.");
   if(job.pdfAmbiguous&&!(job.pdfCandidates||[]).some(candidate=>candidate.meta))throw new Error("Association PDF ambiguë sans candidat conservé.");
   for(const meta of metas){
    const key=String(meta.jobId||job.id)+"|"+String(meta.role||"");
    if(seen.has(key))continue;seen.add(key);
    if(!meta.chunked)throw new Error("Métadonnées de stockage par morceaux absentes pour "+(meta.name||meta.role||"un fichier")+".");
    const file=await loadChunkedFile(meta);
    if(Number(file.size)!==Number(meta.size))throw new Error("Taille reconstruite incorrecte pour "+(meta.name||meta.role||"un fichier")+".");
    if(meta.role==="pdf"||String(meta.role||"").startsWith("pdf-candidate")){
     const validation=await validatePdfFile(file);
     if(!validation.ok)throw new Error("PDF invalide (« "+(meta.name||"sans nom")+" ») : "+(validation.reason||"lecture impossible"));
    }
   }
   verified.push({...job,diagnosticLastCheck:{at:Date.now(),passed:metas.length,failed:0,messages:["Toutes les sources référencées ont été relues depuis IndexedDB."]}});
  }catch(error){failures.push((job.video?.name||job.pdf?.name||job.id)+" : "+(error.message||String(error)));}
  if(index%3===0){$("#batchProgress").textContent="Contrôle du lot "+batchId+" : "+(index+1)+"/"+jobs.length+" tâches vérifiées…";await new Promise(resolve=>setTimeout(resolve,0));}
 }
 if(failures.length){$("#batchProgress").textContent="Récupération bloquée : "+failures.length+" tâche(s) nécessitent une réparation. Aucun élément n’a été activé.";toast("Lot non réactivé : "+failures.length+" source(s) manquante(s) ou illisible(s). Les fichiers conservés restent disponibles pour réparation.");await renderImportDiagnostics();return;}
 try{
  await testBatchJobStoreWrite();
  if(!persistBatchImportReport(report))throw new Error("Le bilan du lot n’a pas pu être sauvegardé.");
  const activated=verified.map(job=>({...job,state:"ready",activationState:"active",preparationOnly:false,lastError:"",recoveredBatchAt:Date.now()}));
  await saveJobsAtomically(activated);
  batchQueue=activated.map(job=>({...job,video:job.video?restoreFile(job.video):null,pdf:job.pdf?restoreFile(job.pdf):null,descriptor:job.descriptor?restoreFile(job.descriptor):null}));
  batchReanalysisPreflight=null;
  await renderBatchPreview();
  go("bulk");
  $("#batchProgress").textContent="Lot récupéré sans réimport : "+batchQueue.length+" tâche(s) restaurée(s). Lance maintenant « Vérifier le lot avant réanalyse », puis la réanalyse Gemini si tous les contrôles sont validés.";
  toast("Lot récupéré : "+batchQueue.length+" tâche(s). Aucune vidéo ni fiche déjà intégrée n’a été réimportée.");
 }catch(error){
  $("#batchProgress").textContent="Récupération annulée : "+(error.message||String(error))+". Les tâches restent conservées hors de la file active.";
  toast("Activation impossible. Le lot reste en préparation, sans suppression de données.");
 }
}

async function renderImportDiagnostics(){
 const host=$("#importDiagnostics");if(!host)return;
 host.innerHTML='<p>Vérification des fichiers temporaires…</p>';
 try{
  const [rows,recoverableBatches,pendingRecoveries]=await Promise.all([collectImportDiagnostics(),findImportedJobsMissingReports(),findPendingJobsMissingReports()]),stagingBatches=summarizeStagingBatchRecovery(await allJobs(),[loadLastBatchImportReport(),...loadBatchImportHistory()]),bad=rows.filter(row=>row.integrity==="à vérifier").length,interrupted=rows.filter(row=>row.state==="préparation interrompue").length,staging=rows.filter(row=>row.state==="lot ZIP non activé").length,pending=rows.filter(row=>row.gemini==="pending"||row.gemini==="running").length,geminiErrors=rows.filter(row=>row.gemini==="error").length,missingSourceIds=rows.filter(row=>row.sourceIdsMissing).length,orphanedChunks=rows.orphanedChunks||[],orphanedBytes=orphanedChunks.reduce((sum,item)=>sum+item.bytes,0);
  const historyIssue=batchImportHistoryReadIssue,lastReportIssue=lastBatchImportReportReadIssue;
  const recommendations=[];
  if(historyIssue)recommendations.push({level:"danger",title:"Historique des imports illisible",count:1,action:historyIssue+" Exporte un diagnostic et conserve cet appareil avant toute réparation."});
  if(lastReportIssue)recommendations.push({level:"danger",title:"Dernier bilan d’import illisible",count:1,action:lastReportIssue+" Exporte un diagnostic et conserve cet appareil avant toute réparation."});
  if(bad)recommendations.push({level:"danger",title:"Intégrité de fichiers à contrôler",count:bad,action:"Ouvre les imports concernés, teste la lecture puis réassocie les sources manquantes si nécessaire."});
  if(interrupted)recommendations.push({level:"warning",title:"Préparations interrompues",count:interrupted,action:"Vérifie les sources et utilise « Vérifier et reprendre cet import » lorsque les fichiers sont complets."});if(staging)recommendations.push({level:"warning",title:"Lots ZIP non activés",count:staging,action:"Ces éléments incomplets sont conservés hors de la file active. Réimporte l’archive complète après vérification ; ils ne seront pas mélangés à l’ancien lot."});
  if(missingSourceIds)recommendations.push({level:"warning",title:"Provenance de fichiers manquante",count:missingSourceIds,action:"Ces fiches importées n’ont plus d’identifiants de sources exploitables. Leur présence dans la bibliothèque n’est pas remise en cause, mais leur rattachement exact aux fichiers d’origine ne peut pas être certifié. Conserve les données et évite toute réassociation automatique."});
  if(geminiErrors)recommendations.push({level:"warning",title:"Analyses Gemini en erreur",count:geminiErrors,action:"Vérifie la clé, le quota et le PDF, puis relance uniquement l’analyse concernée."});
  if(pending)recommendations.push({level:"info",title:"Analyses Gemini en attente ou à reprendre",count:pending,action:"Reprends les analyses utiles depuis chaque import ; les analyses déjà terminées ne sont pas relancées."});
  if(orphanedChunks.length)recommendations.push({level:"caution",title:"Morceaux sans travail référent",count:orphanedChunks.length,action:"Exporte le diagnostic et vérifie ces groupes avant toute décision. Aucun nettoyage automatique n’est effectué."});
  if(!recommendations.length)recommendations.push({level:"success",title:"Aucune anomalie prioritaire détectée",count:0,action:"Les travaux visibles ne présentent pas d’alerte connue. Cela ne remplace pas un test réel des médias dans la bibliothèque."});
  const maintenance={generatedAt:new Date().toISOString(),status:recommendations.some(x=>x.level==="danger")?"à traiter":recommendations.some(x=>["warning","caution"].includes(x.level))?"surveillance":"stable",counts:{jobs:rows.length,bad,interrupted,geminiErrors,pending,missingSourceIds,orphanedGroups:orphanedChunks.length,orphanedBytes,historyUnreadable:Boolean(historyIssue),lastReportUnreadable:Boolean(lastReportIssue)},historyIssue:historyIssue||null,lastReportIssue:lastReportIssue||null,recommendations};
  const details=rows.map(row=>'<article class="import-diagnostic-item"><div><b>'+escapeHTML(row.name)+'</b><span class="batch-status '+(row.integrity==="à vérifier"?"is-warning":row.imported?"is-done":"")+'">'+escapeHTML(row.state)+'</span></div><p>'+escapeHTML(row.integrity)+' · '+row.files.length+' fichier(s) suivi(s) · '+(row.sourceIdsMissing?'provenance source absente':row.sourceIdCount?row.sourceIdCount+' source(s) liée(s)':'aucune source associée')+' · Gemini : '+escapeHTML(row.gemini)+'</p>'+(row.files.length?'<ul>'+row.files.map(file=>'<li>'+escapeHTML(file.name)+' — '+escapeHTML(file.role)+' : '+escapeHTML(file.integrity)+(file.chunked?' ('+file.actual+'/'+file.expected+' morceaux · '+file.actualBytes+'/'+file.expectedBytes+' octets)':'')+' · '+(file.hasFingerprint?'empreinte SHA-256 disponible':'empreinte à établir lors d’une réparation')+'</li>').join("")+'</ul>':'')+(row.repairHistory?.length?'<div class="diagnostic-repair-history"><b>Historique des réparations</b><ul>'+row.repairHistory.map(entry=>'<li>'+new Date(entry.at||0).toLocaleString('fr-FR')+' · '+(entry.kind==="batch"?"réparation groupée":"réparation individuelle")+' · '+escapeHTML(entry.files.join(", "))+' · '+(entry.status==="rolled-back"?"annulée":"active")+'</li>').join("")+'</ul></div>':'')+(row.repairHistory?.some(entry=>entry.status==="active")&&!row.imported?'<button type="button" class="secondary-btn" data-diagnostic-rollback="'+escapeHTML(row.id)+'">Annuler la dernière réparation</button>':'')+(row.state==="préparation interrompue"&&!row.imported?'<button type="button" class="secondary-btn" data-diagnostic-resume="'+escapeHTML(row.id)+'">Vérifier et reprendre cet import</button>':'')+(row.files.filter(file=>!row.imported&&file.integrity!=="intègre"&&file.repairType).map(file=>'<label class="diagnostic-repair-source">Réassocier '+escapeHTML(file.repairType)+' · '+escapeHTML(file.name)+'<input type="file" accept="'+(file.repairType==="video"?"video/*":file.repairType==="pdf"?".pdf,application/pdf":"*/*")+'" data-diagnostic-repair="'+escapeHTML(row.id)+'" data-diagnostic-repair-role="'+escapeHTML(file.role)+'" data-diagnostic-repair-target="'+escapeHTML(file.target)+'"></label>').join(""))+(row.files.some(file=>!row.imported&&file.integrity!=="intègre"&&file.repairType)?'<label class="diagnostic-repair-source">Réparer plusieurs fichiers de cet import<input type="file" multiple accept="video/*,.pdf,application/pdf,.txt,.md,.json" data-diagnostic-repair-multiple="'+escapeHTML(row.id)+'"></label>':'')+(row.lastError?'<small>'+escapeHTML(row.lastError)+'</small>':'')+(row.diagnosticLastCheck?'<div class="diagnostic-last-check"><b>Dernier test : </b>'+new Date(row.diagnosticLastCheck.at||0).toLocaleString('fr-FR')+' · '+Number(row.diagnosticLastCheck.passed||0)+' lisible(s) · '+Number(row.diagnosticLastCheck.failed||0)+' problème(s) · '+Number(row.diagnosticLastCheck.fingerprintsVerified||0)+' empreinte(s) SHA-256 vérifiée(s)<ul>'+(row.diagnosticLastCheck.messages||[]).map(message=>'<li>'+escapeHTML(message)+'</li>').join('')+'</ul></div>':'')+(row.imported?'':'<div class="import-diagnostic-actions"><button type="button" class="secondary-btn" data-diagnostic-verify="'+escapeHTML(row.id)+'">Tester la lecture des fichiers</button>'+(row.gemini!=="done"&&row.files.some(file=>file.role==="pdf")?'<button type="button" class="secondary-btn" data-diagnostic-gemini="'+escapeHTML(row.id)+'">Réessayer Gemini pour ce PDF</button>':'')+'</div>')+'</article>').join("");
  const orphanDetails=orphanedChunks.length?'<div class="diagnostic-orphan-summary"><b>'+orphanedChunks.length+' groupe(s) de morceaux sans travail référent · '+(orphanedBytes/1048576).toFixed(1)+' Mo</b><ul>'+orphanedChunks.map(item=>'<li>Travail '+escapeHTML(item.jobId)+' · '+escapeHTML(item.role)+' · '+item.chunks+' morceau(x) · '+item.bytes+' octets · index : '+item.indexes.join(", ")+(item.duplicateIndexes?' · '+item.duplicateIndexes+' index dupliqué(s)':'')+(item.invalidIndex?' · index invalide':'')+' <button type="button" class="secondary-btn" data-orphan-export="'+escapeHTML(item.jobId)+'" data-orphan-role="'+escapeHTML(item.role)+'">Exporter une copie de récupération</button></li>').join("")+'</ul><small>Ces données sont uniquement signalées. Aucun nettoyage automatique n’est effectué.</small></div>':'';
  const maintenanceHtml='<section class="import-maintenance '+maintenance.status.replace(/[^a-z]/g,"-")+'"><div class="maintenance-heading"><b>Centre de maintenance</b><span>'+({ "à traiter":"Des vérifications prioritaires sont nécessaires",surveillance:"Des points demandent une vérification",stable:"Aucune anomalie prioritaire détectée"}[maintenance.status])+'</span></div><div class="maintenance-metrics"><span><b>'+bad+'</b> fichiers à vérifier</span><span><b>'+interrupted+'</b> imports interrompus</span><span><b>'+geminiErrors+'</b> erreurs Gemini</span><span><b>'+missingSourceIds+'</b> provenance(s) manquante(s)</span><span><b>'+pending+'</b> analyses en attente</span><span><b>'+orphanedChunks.length+'</b> groupes orphelins</span></div><ol>'+recommendations.map(item=>'<li class="maintenance-'+item.level+'"><div><b>'+escapeHTML(item.title)+'</b>'+(item.count?'<span>'+item.count+'</span>':'')+'</div><p>'+escapeHTML(item.action)+'</p></li>').join("")+'</ol><small>Les recommandations sont informatives : aucune réparation, relance IA ou suppression de média n’est lancée automatiquement.</small></section>';
  const stagingRecoveryHtml=stagingBatches.length?'<section class="import-recovery-panel staging-recovery-panel"><b>Lots ZIP interrompus conservés ('+stagingBatches.length+')</b><p>Chaque lot est contrôlé séparément. La récupération relit les médias conservés et vérifie le manifeste avant de remettre les tâches dans la file de réanalyse.</p>'+stagingBatches.map(item=>'<div class="import-recovery-row"><span><b>'+escapeHTML(item.batchId)+'</b> · '+item.items+'/'+item.expectedTasks+' tâche(s) · '+item.manifestSources+'/'+item.expectedSources+' source(s) au manifeste</span><small class="'+(item.structurallyRecoverable?'diagnostic-ready':'diagnostic-blocked')+'">'+(item.structurallyRecoverable?'Structure cohérente : contrôle intégral des médias possible.':'Reprise bloquée : manifeste ou associations incomplets.')+'</small>'+(item.structurallyRecoverable?'<button type="button" class="secondary-btn" data-recover-staging-batch="'+escapeHTML(item.batchId)+'">Contrôler et récupérer ce lot</button>':'<small>Réimporte l’archive ZIP complète pour reconstruire les sources manquantes. Les données déjà conservées ne sont pas supprimées.</small>')+'</div>').join('')+'<small>Aucune activation n’a lieu avant la vérification de chaque vidéo, PDF et descriptif. Les autres files restent intactes.</small></section>':'';const recoveryHtml=recoverableBatches.length?'<section class="import-recovery-panel"><b>Résultats terminés à réconcilier ('+recoverableBatches.reduce((sum,item)=>sum+item.jobs.length,0)+')</b><p>Certains travaux sont marqués comme intégrés, mais leur résultat manque dans le bilan. Tu peux reconstruire le bilan depuis les marqueurs locaux, sans relancer l’import.</p>'+recoverableBatches.map(item=>'<div class="import-recovery-row"><span><b>'+escapeHTML(item.batchId)+'</b> · '+item.jobs.length+' résultat(s) à récupérer</span><button type="button" class="secondary-btn" data-export-batch-structure="'+escapeHTML(item.batchId)+'">Exporter le diagnostic du lot (sans médias)</button><button type="button" class="secondary-btn" data-verify-batch-storage="'+escapeHTML(item.batchId)+'">Vérifier l’intégrité des médias conservés</button><button type="button" class="secondary-btn" data-rebuild-import-report="'+escapeHTML(item.batchId)+'">Reconstruire ce bilan</button></div>').join("")+'</section>':'';host.innerHTML=stagingRecoveryHtml+recoveryHtml+maintenanceHtml+'<div class="import-diagnostic-summary"><b>'+rows.length+' travail(aux) local(aux)</b><span>'+bad+' intégrité(s) à vérifier</span><span>'+interrupted+' préparation(s) interrompue(s)</span><span>'+pending+' analyse(s) Gemini à reprendre</span><span>'+orphanedChunks.length+' groupe(s) de morceaux orphelins</span></div>'+orphanDetails+(rows.length?details:'<p>Aucun travail temporaire enregistré.</p>');
  if(pendingRecoveries.length){const panel=document.createElement("section");panel.className="import-recovery-panel";panel.innerHTML="<b>Files actives sans bilan historique</b><p>Reconstruction possible uniquement si les compteurs, sources et tâches concordent.</p>"+pendingRecoveries.map(item=>"<div class=\"import-recovery-row\"><span>"+escapeHTML(item.batchId)+" · "+item.jobs.length+" tâche(s) · "+Number(item.input.extracted||0)+" source(s) annoncée(s)</span><button type=\"button\" class=\"secondary-btn\" data-export-batch-structure=\""+escapeHTML(item.batchId)+"\">Exporter le diagnostic du lot (sans médias)</button><button type=\"button\" class=\"secondary-btn\" data-verify-batch-storage=\""+escapeHTML(item.batchId)+"\">Vérifier l’intégrité des médias conservés</button><button type=\"button\" class=\"secondary-btn\" data-rebuild-pending-batch-report=\""+escapeHTML(item.batchId)+"\">Contrôler et reconstruire le bilan</button></div>").join("");host.prepend(panel);}host.dataset.diagnostics=JSON.stringify(rows);host.dataset.orphanedChunks=JSON.stringify(orphanedChunks);host.dataset.maintenance=JSON.stringify(maintenance);
 }catch(error){host.innerHTML='<p class="diagnostic-error">Diagnostic impossible : '+escapeHTML(error.message||String(error))+'</p>';}
}

async function repairImportDiagnosticSource(jobId,role,file,target=role){
 if(!file)return false;
 const jobs=await allJobs(),job=jobs.find(item=>String(item.id)===String(jobId));
 if(!job||job.imported){toast("Travail introuvable ou déjà intégré ; aucune modification effectuée.");return false;}
 let current=null,repairType=null,index=-1;
 if(target==="video"||target==="pdf"||target==="descriptor"){current=job[target];repairType=target;}
 else if(/^pdfs:\d+$/.test(target)){index=Number(target.split(":")[1]);current=job.pdfs?.[index]||null;repairType="pdf";}
 else if(/^pdfCandidates:\d+$/.test(target)){index=Number(target.split(":")[1]);current=job.pdfCandidates?.[index]?.meta||null;repairType="pdf";}
 if(!current||!repairType){toast("La source à réparer n’existe plus dans ce travail.");return false;}
 if(Number(file.size)!==Number(current.size)){toast("Taille différente : le fichier n’a pas été associé. Sélectionne la source de même taille.");return false;}
 const oldName=String(current.name||"").trim().toLowerCase(),newName=String(file.name||"").trim().toLowerCase();
 const expected=repairType==="video"?"video/":repairType==="pdf"?"application/pdf":"";
 if(expected&&file.type&&!file.type.startsWith(expected)){toast("Le type du fichier ne correspond pas au média attendu.");return false;}
 let oldFingerprint=current.fingerprint||null,newFingerprint=null;
 try{newFingerprint=await fingerprintBlobInChunks(file);}catch(error){console.warn("Empreinte du fichier de remplacement impossible.",error);}
 if(!oldFingerprint){
  try{const previous=await loadChunkedFile(current);oldFingerprint=await fingerprintBlobInChunks(previous);}catch(error){console.warn("L’ancienne source ne peut pas être empreintée ; une validation manuelle sera nécessaire.",error);}
 }
 const sameContent=!!oldFingerprint&&!!newFingerprint&&oldFingerprint===newFingerprint;
 if(!sameContent){
  const reason=!oldFingerprint||!newFingerprint?"L’identité du contenu ne peut pas être certifiée (empreinte indisponible ou ancien fichier illisible).":"Le contenu du fichier est différent de l’original.";
  if(!confirm(reason+" La taille correspond ("+file.size+" octets), mais cela ne garantit pas une identité. Confirmer explicitement le remplacement de « "+current.name+" » par « "+file.name+" » ?"))return false;
 }else if(oldName!==newName&&!confirm("Le contenu est identique (empreinte SHA-256 vérifiée), mais le nom diffère. Confirmer cette réassociation ?"))return false;
 const storageRole=current.role||repairType,stagingId=String(job.id)+"-repair-"+storageRole+"-"+Date.now();
 let staged=null,committed=false;
 try{
  staged=await persistBlobInChunks(file,file,stagingId,storageRole,null,newFingerprint);
  if(newFingerprint&&staged.fingerprint!==newFingerprint)throw new Error("L’empreinte du fichier a changé pendant sa préparation ; l’ancienne source est conservée.");
  await loadChunkedFile(staged);
  const oldMeta=current;
  if(target==="video"||target==="pdf"||target==="descriptor")job[target]=staged;
  else if(target.startsWith("pdfs:")){job.pdfs[index]=staged;if(job.pdf===oldMeta)job.pdf=staged;}
  else if(target.startsWith("pdfCandidates:")){job.pdfCandidates[index]={...job.pdfCandidates[index],name:staged.name,size:staged.size,meta:staged};}
  if(Array.isArray(job.pdfs))job.pdfs=job.pdfs.map(meta=>meta===oldMeta?staged:meta);
  if(Array.isArray(job.pdfCandidates))job.pdfCandidates=job.pdfCandidates.map(candidate=>candidate?.meta===oldMeta?{...candidate,name:staged.name,size:staged.size,meta:staged}:candidate);
  job.cleanupMetas=[...(job.cleanupMetas||[]),oldMeta].filter((meta,index,array)=>meta?.chunked&&array.findIndex(other=>other.jobId===meta.jobId&&other.role===meta.role)===index);
  job.repairHistory=[...(job.repairHistory||[]),{id:crypto.randomUUID(),at:Date.now(),kind:"single",status:"active",changes:[{target,oldMeta,newMeta:staged}]}];
  job.diagnosticLastCheck={at:Date.now(),passed:1,failed:0,messages:["Source réassociée et relue : "+file.name+" ("+file.size+" octets). Ancienne source conservée jusqu’au nettoyage normal après intégration."]};
  await saveJob(job);committed=true;
  const active=batchQueue.find(item=>String(item.id)===String(job.id));
  if(active)Object.assign(active,job);
  toast("Fichier réassocié et vérifié. L’ancienne source est conservée pour éviter toute perte.");
  await renderImportDiagnostics();
  if(currentView==="bulk")await renderBatchPreview();
  return true;
 }catch(error){
  if(staged&&!committed){try{await deleteImportChunks(stagingId,storageRole);}catch(cleanupError){console.warn("Nettoyage du fichier de réparation impossible ; les morceaux restent conservés.",cleanupError);}}
  toast("Réassociation impossible : "+(error.message||String(error))+". La source précédente est conservée.");
  return false;
 }
}

async function repairImportDiagnosticSources(jobId,files){
 if(!files?.length)return;
 const rows=await collectImportDiagnostics(),row=rows.find(item=>String(item.id)===String(jobId));
 if(!row||row.imported){toast("Travail introuvable ou déjà intégré ; aucune modification effectuée.");return;}
 const jobs=await allJobs(),job=jobs.find(item=>String(item.id)===String(jobId));
 if(!job||job.imported){toast("Travail introuvable ou déjà intégré ; aucune modification effectuée.");return;}
 const candidates=row.files.filter(item=>item.integrity!=="intègre"&&item.repairType),used=new Set(),matches=[],unmatched=[];
 const classify=file=>file.type?.startsWith("video/")||/\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(file.name)?"video":file.type==="application/pdf"||/\.pdf$/i.test(file.name)?"pdf":"descriptor";
 for(const file of files){
  const kind=classify(file),sameName=candidates.filter(item=>item.repairType===kind&&Number(item.expectedBytes)===Number(file.size)&&String(item.name).trim().toLowerCase()===String(file.name).trim().toLowerCase()&&!used.has(item.target));
  const sameSize=candidates.filter(item=>item.repairType===kind&&Number(item.expectedBytes)===Number(file.size)&&!used.has(item.target));
  const found=sameName.length===1?sameName[0]:sameName.length===0&&sameSize.length===1?sameSize[0]:null;
  if(!found){unmatched.push(file.name+(sameName.length>1||sameSize.length>1?" (association ambiguë)":" (aucune correspondance unique)"));continue;}
  used.add(found.target);matches.push({file,target:found.target,role:found.role,repairType:found.repairType,name:found.name});
 }
 if(!matches.length){toast("Aucune association unique trouvée. Vérifie les noms, tailles et types des fichiers.");return;}
 const preview=matches.map(item=>item.file.name+" → "+item.name+" ("+item.repairType+")").join("\n");
 const skipped=unmatched.length?"\n\nFichiers ignorés :\n"+unmatched.join("\n"):"";
 if(!confirm("Associations proposées :\n\n"+preview+skipped+"\n\nLes fichiers seront tous préparés et vérifiés avant de modifier le travail. Continuer ?"))return;
 const stagedItems=[],confirmation=[],updated={...job,pdfs:Array.isArray(job.pdfs)?job.pdfs.slice():job.pdfs,pdfCandidates:Array.isArray(job.pdfCandidates)?job.pdfCandidates.map(item=>({...item})):job.pdfCandidates,cleanupMetas:[...(job.cleanupMetas||[])]};
 let committed=false;
 try{
  for(let index=0;index<matches.length;index++){
   const item=matches[index],file=item.file;
   let current=null,targetIndex=-1;
   if(item.target==="video"||item.target==="pdf"||item.target==="descriptor")current=job[item.target];
   else if(/^pdfs:\d+$/.test(item.target)){targetIndex=Number(item.target.split(":")[1]);current=job.pdfs?.[targetIndex]||null;}
   else if(/^pdfCandidates:\d+$/.test(item.target)){targetIndex=Number(item.target.split(":")[1]);current=job.pdfCandidates?.[targetIndex]?.meta||null;}
   if(!current||Number(current.size)!==Number(file.size))throw new Error("La source « "+item.name+" » a changé depuis le diagnostic. Actualise le diagnostic avant de recommencer.");
   const expected=item.repairType==="video"?"video/":item.repairType==="pdf"?"application/pdf":"";
   if(expected&&file.type&&!file.type.startsWith(expected)&&!(item.repairType==="pdf"&&/\.pdf$/i.test(file.name)))throw new Error("Type de fichier incompatible pour "+file.name+".");
   let oldFingerprint=current.fingerprint||null,newFingerprint=null;
   try{newFingerprint=await fingerprintBlobInChunks(file);}catch(error){console.warn("Empreinte du fichier de remplacement impossible.",error);}
   if(!oldFingerprint){try{oldFingerprint=await fingerprintBlobInChunks(await loadChunkedFile(current));}catch(error){console.warn("Ancienne source non empreintable ; validation manuelle requise.",error);}}
   const sameContent=!!oldFingerprint&&!!newFingerprint&&oldFingerprint===newFingerprint;
   if(!sameContent)confirmation.push(file.name+" : contenu différent ou identité non vérifiable");
   else if(String(current.name||"").trim().toLowerCase()!==String(file.name||"").trim().toLowerCase())confirmation.push(file.name+" : contenu identique, nom différent");
   const storageRole=current.role||item.repairType,stagingId=String(job.id)+"-repair-multi-"+Date.now()+"-"+index;
   const staged=await persistBlobInChunks(file,file,stagingId,storageRole,null,newFingerprint);
   stagedItems.push({item,current,staged,targetIndex,storageRole});
   if(newFingerprint&&staged.fingerprint!==newFingerprint)throw new Error("L’empreinte de "+file.name+" a changé pendant sa préparation.");
   await loadChunkedFile(staged);
  }
  if(confirmation.length&&!confirm("Vérification des contenus :\n\n"+confirmation.join("\n")+"\n\nConfirmer explicitement ces remplacements ?"))throw new Error("Réparation annulée : aucune référence n’a été modifiée.");
  for(const entry of stagedItems){
   const {item,current,staged,targetIndex}=entry,oldMeta=current;
   if(item.target==="video"||item.target==="pdf"||item.target==="descriptor")updated[item.target]=staged;
   else if(item.target.startsWith("pdfs:")){updated.pdfs[targetIndex]=staged;if(updated.pdf===oldMeta)updated.pdf=staged;}
   else if(item.target.startsWith("pdfCandidates:"))updated.pdfCandidates[targetIndex]={...updated.pdfCandidates[targetIndex],name:staged.name,size:staged.size,meta:staged};
   if(Array.isArray(updated.pdfs))updated.pdfs=updated.pdfs.map(meta=>meta===oldMeta?staged:meta);
   if(Array.isArray(updated.pdfCandidates))updated.pdfCandidates=updated.pdfCandidates.map(candidate=>candidate?.meta===oldMeta?{...candidate,name:staged.name,size:staged.size,meta:staged}:candidate);
   updated.cleanupMetas.push(oldMeta);
  }
  updated.cleanupMetas=updated.cleanupMetas.filter((meta,index,array)=>meta?.chunked&&array.findIndex(other=>other.jobId===meta.jobId&&other.role===meta.role)===index);
  updated.repairHistory=[...(updated.repairHistory||[]),{id:crypto.randomUUID(),at:Date.now(),kind:"batch",status:"active",changes:stagedItems.map(entry=>({target:entry.item.target,oldMeta:entry.current,newMeta:entry.staged}))}];
  updated.diagnosticLastCheck={at:Date.now(),passed:stagedItems.length,failed:0,messages:stagedItems.map(entry=>"Source réassociée et relue : "+entry.staged.name+" ("+entry.staged.size+" octets).")};
  await saveJob(updated);committed=true;
  const active=batchQueue.find(item=>String(item.id)===String(job.id));if(active)Object.assign(active,updated);
  toast(stagedItems.length+" fichier(s) réparé(s) et vérifié(s). Les anciennes sources sont conservées.");
  await renderImportDiagnostics();if(currentView==="bulk")await renderBatchPreview();
 }catch(error){
  if(!committed){for(const entry of stagedItems){try{await deleteImportChunks(entry.staged.jobId,entry.storageRole);}catch(cleanupError){console.warn("Nettoyage d’un fichier préparé impossible ; ses morceaux restent conservés.",cleanupError);}}}
  toast("Réparation multiple non appliquée : "+(error.message||String(error))+". Les références précédentes sont conservées.");
 }
}
function sameImportRepairMeta(left,right){
 if(!left||!right)return false;
 if(left.chunked&&right.chunked)return String(left.jobId)===String(right.jobId)&&String(left.role)===String(right.role);
 return String(left.name||"")===String(right.name||"")&&Number(left.size||0)===Number(right.size||0);
}
function getImportRepairTargetMeta(job,target){
 if(target==="video"||target==="pdf"||target==="descriptor")return job[target]||null;
 if(/^pdfs:\d+$/.test(target))return job.pdfs?.[Number(target.split(":")[1])]||null;
 if(/^pdfCandidates:\d+$/.test(target))return job.pdfCandidates?.[Number(target.split(":")[1])]?.meta||null;
 return null;
}
function setImportRepairTargetMeta(job,target,expected,next){
 const current=getImportRepairTargetMeta(job,target);
 if(!sameImportRepairMeta(current,expected))throw new Error("Une référence a changé depuis la dernière réparation. Actualise le diagnostic.");
 if(target==="video"||target==="pdf"||target==="descriptor")job[target]=next;
 else if(target.startsWith("pdfs:"))job.pdfs[Number(target.split(":")[1])]=next;
 else if(target.startsWith("pdfCandidates:")){const index=Number(target.split(":")[1]);job.pdfCandidates[index]={...job.pdfCandidates[index],name:next.name,size:next.size,meta:next};}
 if(job.pdf===expected)job.pdf=next;
 if(Array.isArray(job.pdfs))job.pdfs=job.pdfs.map(meta=>sameImportRepairMeta(meta,expected)?next:meta);
 if(Array.isArray(job.pdfCandidates))job.pdfCandidates=job.pdfCandidates.map(candidate=>sameImportRepairMeta(candidate?.meta,expected)?{...candidate,name:next.name,size:next.size,meta:next}:candidate);
}
async function rollbackImportDiagnosticRepair(jobId){
 const jobs=await allJobs(),job=jobs.find(item=>String(item.id)===String(jobId));
 if(!job||job.imported){toast("Travail introuvable ou déjà intégré ; aucune annulation effectuée.");return;}
 const history=job.repairHistory||[],entry=[...history].reverse().find(item=>item.status==="active");
 if(!entry||!entry.changes?.length){toast("Aucune réparation active à annuler.");return;}
 if(!confirm("Annuler la dernière opération de réparation ("+entry.changes.length+" fichier(s)) ? Les anciennes sources seront restaurées et les fichiers remplacés resteront conservés."))return;
 const updated={...job,pdfs:Array.isArray(job.pdfs)?job.pdfs.slice():job.pdfs,pdfCandidates:Array.isArray(job.pdfCandidates)?job.pdfCandidates.map(item=>({...item})):job.pdfCandidates,cleanupMetas:[...(job.cleanupMetas||[])],repairHistory:history.map(item=>item.id===entry.id?{...item,status:"rolled-back",rolledBackAt:Date.now()}:item)};
 let committed=false;
 try{
  for(const change of entry.changes){
   const current=getImportRepairTargetMeta(updated,change.target);
   if(!sameImportRepairMeta(current,change.newMeta))throw new Error("La source actuelle ne correspond plus à l’historique ; aucune annulation n’a été appliquée.");
   await loadChunkedFile(change.oldMeta);
  }
  for(const change of entry.changes){
   const current=getImportRepairTargetMeta(updated,change.target);
   setImportRepairTargetMeta(updated,change.target,current,change.oldMeta);
   updated.cleanupMetas=updated.cleanupMetas.filter(meta=>!sameImportRepairMeta(meta,change.oldMeta));
   updated.cleanupMetas.push(current);
  }
  updated.cleanupMetas=updated.cleanupMetas.filter((meta,index,array)=>meta?.chunked&&array.findIndex(other=>other.jobId===meta.jobId&&other.role===meta.role)===index);
  updated.diagnosticLastCheck={at:Date.now(),passed:entry.changes.length,failed:0,messages:entry.changes.map(change=>"Ancienne source restaurée : "+(change.oldMeta?.name||"Fichier")+".")};
  await saveJob(updated);committed=true;
  const active=batchQueue.find(item=>String(item.id)===String(job.id));if(active)Object.assign(active,updated);
  toast("Réparation annulée. Les anciennes sources sont de nouveau référencées ; aucun fichier n’a été supprimé.");
  await renderImportDiagnostics();if(currentView==="bulk")await renderBatchPreview();
 }catch(error){toast(committed?"Annulation enregistrée, mais l’actualisation de l’écran a échoué : "+(error.message||String(error)):"Annulation impossible : "+(error.message||String(error))+". Les références enregistrées sont conservées.");}
}
async function resumeInterruptedImportJob(jobId){
 const jobs=await allJobs(),job=jobs.find(item=>String(item.id)===String(jobId));
 if(!job||job.imported||job.state!=="interrupted"){toast("Cet import n’est pas disponible pour une reprise.");return;}
 const metas=[job.video,job.pdf,job.descriptor,...(job.pdfs||[]),...(job.pdfCandidates||[]).map(item=>item.meta)].filter(Boolean),seen=new Set(),messages=[];
 let passed=0,failed=0;
 for(const meta of metas){
  const key=meta.chunked?String(meta.jobId)+"|"+String(meta.role):String(meta.name)+"|"+String(meta.size);
  if(seen.has(key))continue;seen.add(key);
  try{
   const file=await loadChunkedFile(meta);
   if(meta.role==="pdf"||String(meta.role||"").startsWith("pdf-candidate")){const validation=await validatePdfFile(file);if(!validation.ok)throw new Error(validation.reason||"PDF invalide");}
   passed++;messages.push("Source vérifiée : "+(meta.name||"fichier")+".");
  }catch(error){failed++;messages.push("Source indisponible : "+(meta.name||"fichier")+" — "+(error.message||String(error)));}
 }
 const hasMainSource=job.kind==="orphan-pdf"?!!job.pdf:!!job.video;
 if(!hasMainSource){failed++;messages.push("Source principale absente : réimporte le fichier d’origine pour reprendre cet élément.");}
 job.diagnosticLastCheck={at:Date.now(),passed,failed,messages};
 if(failed){
  await saveJob(job);const active=batchQueue.find(item=>String(item.id)===String(job.id));if(active)Object.assign(active,job);
  toast("Reprise impossible pour le moment : "+failed+" élément(s) nécessitent une réparation. Les analyses existantes sont conservées.");
  await renderImportDiagnostics();return;
 }
 job.state="staged";job.recoveredAt=Date.now();job.recoveryPreviousError=job.lastError||"";job.lastError="";
 if(job.geminiAnalysisStatus==="running")job.geminiAnalysisStatus="pending";
 await saveJob(job);
 let active=batchQueue.find(item=>String(item.id)===String(job.id));
 if(active)Object.assign(active,job);
 else{active={...job,video:job.video?restoreFile(job.video):null,pdf:job.pdf?restoreFile(job.pdf):null,descriptor:job.descriptor?restoreFile(job.descriptor):null};batchQueue.push(active);}
 toast("Import récupéré. Les analyses Gemini déjà terminées sont conservées ; aucune analyse n’a été relancée automatiquement.");
 await renderImportDiagnostics();if(currentView==="bulk")await renderBatchPreview();
}
async function verifyImportDiagnosticJob(jobId){
 const job=batchQueue.find(item=>item.id===jobId)||(await allJobs()).find(item=>item.id===jobId);
 if(!job){toast("Cet import n’est plus présent dans la file locale.");await renderImportDiagnostics();return;}
 const metas=[job.video,job.pdf,job.descriptor,...(job.pdfs||[]),...(job.pdfCandidates||[]).map(item=>item.meta)].filter(Boolean),unique=new Map();
 for(const meta of metas){const key=meta.chunked?String(meta.jobId)+"|"+String(meta.role):String(meta.name)+"|"+String(meta.size);if(!unique.has(key))unique.set(key,meta);}
 if(!unique.size){toast("Aucun fichier n’est référencé pour cet import.");return;}
 let passed=0,failed=0,fingerprintsVerified=0;const messages=[];
 for(const meta of unique.values()){
  try{
   const file=await loadChunkedFile(meta),actualFingerprint=await fingerprintBlobInChunks(file);
   if(meta.fingerprint){
    if(!actualFingerprint||actualFingerprint!==meta.fingerprint)throw new Error("Empreinte SHA-256 différente : le contenu ne correspond plus à la source enregistrée.");
    fingerprintsVerified++;messages.push("SHA-256 vérifiée · "+(meta.name||meta.role||"fichier"));
   }else if(actualFingerprint){
    meta.fingerprint=actualFingerprint;meta.fingerprintAlgorithm="sha256-chunked-v1";fingerprintsVerified++;
    messages.push("SHA-256 calculée et enregistrée · "+(meta.name||meta.role||"fichier"));
   }else messages.push("Lecture OK, empreinte indisponible · "+(meta.name||meta.role||"fichier"));
   passed++;
  }catch(error){failed++;messages.push("À réparer · "+(meta.name||meta.role||"fichier")+" : "+(error.message||String(error)));}
 }
 job.diagnosticLastCheck={at:Date.now(),passed,failed,fingerprintsVerified,messages};await saveJob(job);
 const status=failed?"Vérification terminée : "+passed+" fichier(s) lisible(s), "+failed+" problème(s), "+fingerprintsVerified+" empreinte(s) vérifiée(s). Aucun média source n’a été modifié.":"Vérification terminée : "+passed+" fichier(s) lisible(s), "+fingerprintsVerified+" empreinte(s) vérifiée(s). Aucun média source n’a été modifié.";
 $("#batchProgress").textContent=status;toast(status);await renderImportDiagnostics();
}
async function retryImportDiagnosticGemini(jobId){
 let job=batchQueue.find(item=>item.id===jobId);
 if(!job){const stored=(await allJobs()).find(item=>String(item.id)===String(jobId));if(stored){job={...stored,video:stored.video?restoreFile(stored.video):null,pdf:stored.pdf?restoreFile(stored.pdf):null,descriptor:stored.descriptor?restoreFile(stored.descriptor):null};batchQueue.push(job);}}
 if(!job){toast("Cet import n’est plus présent dans le stockage local.");return;}
 if(!job.pdf||job.pdfAmbiguous){toast("Ce PDF est absent ou son association doit d’abord être confirmée.");return;}
 if(job.imported){toast("Cette fiche est déjà intégrée ; aucune nouvelle analyse n’est nécessaire.");return;}
 try{await loadChunkedFile(job.pdf);}catch(error){toast("PDF indisponible : "+(error.message||String(error)));await renderImportDiagnostics();return;}
 job.geminiAnalysisStatus="pending";job.geminiAnalysisError="";await saveJob(job);await renderImportDiagnostics();await analyzeBatchPdfWithGemini(jobId);await renderImportDiagnostics();
}
function exportImportDiagnostics(){
 const host=$("#importDiagnostics"),rows=host?.dataset.diagnostics;if(!rows){toast("Actualise d’abord le diagnostic.");return;}
 const blob=new Blob([JSON.stringify({application:"Wukong",generatedAt:new Date().toISOString(),maintenance:JSON.parse(host.dataset.maintenance||"null"),diagnostics:JSON.parse(rows),orphanedChunks:JSON.parse(host.dataset.orphanedChunks||"[]")},null,2)],{type:"application/json"});
 downloadBlob(blob,"wukong-diagnostic-imports-"+new Date().toISOString().slice(0,10)+".json");
}
async function restoreBatchQueue(){
 const jobs=(await allJobs()).sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
 const interrupted=jobs.filter(q=>q.state==="preparing"||q.state==="staged");for(const q of interrupted){const staging=q.activationState==="staging";q.state="interrupted";if(staging)q.preparationOnly=true;q.lastError=staging?"Préparation ZIP interrompue avant activation : éléments conservés hors de la file active ; réimporte le ZIP complet après vérification.":q.video?"Préparation interrompue : fichiers conservés, vérifie les associations avant de poursuivre.":"Extraction interrompue : données temporaires conservées pour contrôle manuel ; aucun fichier n’a été supprimé.";q.interruptedAt=Date.now();try{await saveJob(q);}catch(error){console.warn("Impossible de marquer l’import interrompu ; les données existantes sont conservées.",error);}}
 const completed=jobs.filter(q=>q.imported);for(const q of completed){
  try{
   const report=findBatchImportReport(q.batchId,[loadLastBatchImportReport(),...loadBatchImportHistory()]);
   if(!report||report.batchId!==q.batchId){console.warn("Bilan du lot absent ou différent ; marqueur importé conservé pour éviter toute perte de résultat.",q.id);continue;}
   if(report&&report.batchId===q.batchId){
    report.results=Array.isArray(report.results)?report.results:[];
    if(!report.results.some(item=>String(item.id)===String(q.id))){
     const knownStatus=["saved","duplicate","review","error"].includes(q.importResultStatus),status=knownStatus?q.importResultStatus:"review";
     const entry={id:q.id,file:q.video?.name||q.pdf?.name||q.descriptor?.name||"Élément sans nom",status,label:q.importResultLabel||(knownStatus?"Résultat reconstitué après interruption":"Statut d’origine inconnu : validation manuelle requise"),analyzed:q.geminiAnalysisStatus==="done",at:q.updatedAt||Date.now(),techniqueId:q.importedTechniqueId||q.attachedTo||null,recoveredAfterInterruption:true,statusNeedsReview:!knownStatus};
     report.results.push(entry);
     for(const sourceId of q.sourceIds||[]){const source=report.manifest?.find(file=>file.id===sourceId);if(source){source.result=status;source.resultLabel=entry.label;source.updatedAt=Date.now();}}
     report.updatedAt=Date.now();if(!persistBatchImportReport(report)){console.warn("Bilan non sauvegardé ; marqueur conservé pour une nouvelle tentative.",q.id);continue;}
    }
   }
  }catch(error){console.warn("Reconstitution du bilan d’import impossible ; le marqueur reste conservé.",error);continue;}
  const cleaned=await cleanupImportedQueueChunks(q);if(cleaned){try{await deleteJob(q.id);}catch(error){console.warn("Suppression du marqueur d’import terminé impossible ; il sera repris au prochain démarrage.",error);}}
 }
 batchQueue=jobs.filter(q=>q.state!=="retired"&&!q.imported&&!q.preparationOnly).map(q=>{const restored={...q,video:q.video?restoreFile(q.video):null,pdf:q.pdf?restoreFile(q.pdf):null,descriptor:q.descriptor?restoreFile(q.descriptor):null};if(restored.geminiAnalysisStatus==="running")restored.geminiAnalysisStatus="pending";return restored;});for(const q of batchQueue)if(q.geminiAnalysisStatus==="pending"||q.state==="interrupted")await saveJob(q);
 const previousReport=loadLastBatchImportReport();if(previousReport)renderBatchImportReport(previousReport,batchQueue.filter(q=>!q.imported&&q.kind!=="orphan-pdf").length);
 if(batchQueue.length){renderBatchPreview();$("#batchProgress").textContent=batchQueue.filter(q=>!q.imported).length+" élément(s) à reprendre dans la file locale · "+batchQueue.filter(q=>q.imported).length+" déjà enregistré(s).";$("#resumeBatchBtn").hidden=false;$("#clearBatchBtn").hidden=false;}
}
async function clearBatchQueue(){if(typeof batchAnalysisRunning!=="undefined"&&batchAnalysisRunning){toast("Mets d’abord l’analyse Gemini en pause.");return;}if(!batchQueue.length)return;if(!confirm("Supprimer les fichiers temporaires de la file d’import ? Les fiches déjà enregistrées ne seront pas touchées."))return;for(const q of [...batchQueue]){try{await deleteImportChunks(q.id);await deleteJob(q.id);batchQueue=batchQueue.filter(item=>item.id!==q.id);}catch(error){console.warn("Nettoyage global interrompu ; les éléments restants sont conservés pour une nouvelle tentative.",error);await renderBatchPreview();$("#batchProgress").textContent="Nettoyage interrompu : "+batchQueue.length+" élément(s) restent dans la file et pourront être supprimés après correction du stockage.";toast("Nettoyage partiel : les éléments restants sont conservés.");return;}}batchQueue=[];$("#batchPreview").innerHTML="";$("#batchProgress").textContent="File temporaire vidée. Les fiches déjà enregistrées sont conservées.";$("#resumeBatchBtn").hidden=true;$("#clearBatchBtn").hidden=true;$("#importBatchBtn").disabled=true;$("#analyzePDFButton").disabled=true;}
function hasUnverifiedBatchSourceIdentity(report){
 return report?.sourceIdentityNeedsReview===true||report?.recoveryNeedsReview===true||report?.manifest?.some(source=>source?.identityNeedsReview===true||source?.status==="needs-review"||source?.kind==="source-non-identifiee")===true;
}
function calculateBatchReanalysisReadiness({candidateCount=0,keyAvailable=false,databaseAvailable=false,missingJobs=0,unreadablePdfs=0,storageWritable=false,freeBytes=null,reconciliationOk=true,reconciliationDetail="Le manifeste, les résultats et les tâches sont cohérents."}={}){
 const checks=[
  {key:"candidates",label:"PDF exploitables disponibles",ok:candidateCount>0,detail:candidateCount+" PDF prêt(s)."},
  {key:"key",label:"Clé Gemini configurée",ok:!!keyAvailable,detail:keyAvailable?"Clé présente sur cet appareil.":"Clé Gemini absente."},
  {key:"database",label:"Base locale accessible",ok:!!databaseAvailable,detail:databaseAvailable?"IndexedDB est accessible.":"Base locale indisponible."},
  {key:"jobs",label:"Travaux sauvegardés",ok:missingJobs===0,detail:missingJobs?missingJobs+" tâche(s) absente(s) du stockage.":"Toutes les tâches sont retrouvées."},
  {key:"pdfs",label:"PDF lisibles et complets",ok:unreadablePdfs===0,detail:unreadablePdfs?unreadablePdfs+" PDF illisible(s) ou incomplet(s).":"Tous les PDF ont passé le contrôle de lecture."},
  {key:"reconciliation",label:"Comptage du lot et bilan réconciliés",ok:!!reconciliationOk,detail:reconciliationDetail},
  {key:"write",label:"Écriture locale possible",ok:!!storageWritable,detail:storageWritable?"Test d’écriture IndexedDB réussi.":"Écriture IndexedDB non confirmée."},
  {key:"space",label:"Espace de stockage disponible",ok:freeBytes==null||freeBytes>=5*1024*1024,detail:freeBytes==null?"Espace libre non communiqué par le navigateur.":(freeBytes/1048576).toFixed(1)+" Mo libres."}
 ];
 return {checks,ready:checks.every(item=>item.ok),candidateCount,blocked:checks.filter(item=>!item.ok).map(item=>item.key)};
}
function batchReanalysisSignature(candidates){
 return candidates.map(q=>[String(q.id),Number(q.pdf?.size||0),String(q.pdf?.fingerprint||q.pdf?.name||"")].join(":")).sort().join("|");
}
async function testBatchJobStoreWrite(){
 const id="__wukong_preflight_"+Date.now()+"_"+Math.random().toString(36).slice(2);
 return new Promise((resolve,reject)=>{
  let settled=false,transaction;
  const fail=error=>{if(settled)return;settled=true;reject(error||new Error("Test d’écriture IndexedDB impossible."));};
  try{transaction=db.transaction(JOB_STORE,"readwrite");const store=transaction.objectStore(JOB_STORE);store.put({id,__wukongPreflight:true});store.delete(id);}
  catch(error){fail(error);return;}
  transaction.oncomplete=()=>{if(settled)return;settled=true;resolve(true);};
  transaction.onerror=()=>fail(transaction.error);
  transaction.onabort=()=>fail(transaction.error||new Error("Test d’écriture IndexedDB annulé."));
 });
}
async function verifyBatchReanalysisReady(){
 if(batchAnalysisRunning){toast("Mets d’abord l’analyse en pause.");return;}
 const candidates=batchQueue.filter(q=>!q.imported&&q.pdf&&!q.pdfAmbiguous);
 const keyAvailable=!!(localStorage.getItem("wukong-gemini-api-key")||"");
 let databaseAvailable=!!db,missingJobs=0,unreadablePdfs=0,storageWritable=false,freeBytes=null,reconciliationOk=false,reconciliationDetail="Le bilan du lot n’a pas encore été contrôlé.",details=[];
 try{
  if(!db)throw new Error("Base locale non initialisée.");
  const stored=await allJobs(),storedIds=new Set(stored.map(job=>String(job.id)));
  missingJobs=candidates.filter(q=>!storedIds.has(String(q.id))).length;
  try{await testBatchJobStoreWrite();storageWritable=true;}catch(error){details.push("Écriture IndexedDB : "+String(error?.message||error));}
  if(navigator.storage?.estimate){try{const estimate=await navigator.storage.estimate();if(Number.isFinite(estimate.quota)&&Number.isFinite(estimate.usage))freeBytes=Math.max(0,estimate.quota-estimate.usage);}catch(error){details.push("Estimation du stockage indisponible : "+String(error?.message||error));}}
  for(let i=0;i<candidates.length;i++){
   const q=candidates[i];
   try{
    if(!storedIds.has(String(q.id)))continue;
    if(!q.pdf||!Number(q.pdf.size))throw new Error("Taille du PDF absente ou nulle.");
    const file=await loadChunkedFile(q.pdf);
    if(Number(file.size)!==Number(q.pdf.size))throw new Error("Taille reconstruite différente de la source.");
    const validation=await validatePdfFile(file);
    if(!validation.ok)throw new Error(validation.reason||"Format PDF invalide.");
   }catch(error){unreadablePdfs++;details.push((q.pdf?.name||q.id)+" : "+String(error?.message||error));}
   if(i%5===0){$("#batchProgress").textContent="Vérification avant réanalyse : "+(i+1)+"/"+candidates.length+" PDF contrôlé(s)…";await new Promise(resolve=>setTimeout(resolve,0));}
  }
  const candidateBatchIds=[...new Set(candidates.map(job=>String(job.batchId||"")).filter(Boolean))];
  if(candidateBatchIds.length!==1){
   reconciliationOk=false;
   reconciliationDetail=candidateBatchIds.length===0?"Identifiant de lot absent : impossible de vérifier le manifeste.":"Plusieurs lots sont mélangés dans la file : sélectionne un seul lot avant réanalyse.";
  }else{
   const batchId=candidateBatchIds[0],batchReport=findBatchImportReport(batchId,[loadLastBatchImportReport(),...loadBatchImportHistory()]);
   if(!batchReport){
    reconciliationOk=false;reconciliationDetail="Bilan historique absent pour ce lot : la réanalyse est bloquée afin d’éviter un comptage erroné.";
   }else if(hasUnverifiedBatchSourceIdentity(batchReport)){
    reconciliationOk=false;
    const unverified=(batchReport.manifest||[]).filter(source=>source?.identityNeedsReview===true||source?.status==="needs-review"||source?.kind==="source-non-identifiee").length;
    reconciliationDetail="Lot "+batchId+" : "+unverified+" source(s) à identifier. Le bilan a été reconstruit avec des marqueurs locaux, sans noms ni rôles fiables ; validation manuelle obligatoire avant toute réanalyse Gemini.";
    details.push(reconciliationDetail);
   }else{
    const batchJobs=stored.filter(job=>String(job.batchId||"")===batchId),reportPersistenceOk=persistBatchImportReport(batchReport);
    const integrity=calculateBatchIntegrity({report:batchReport,batchJobs,results:Array.isArray(batchReport.results)?batchReport.results:[],reportPersistenceOk});
    const expected=integrity.expectedQueueItems,observed=integrity.manifestTaskIds.size,failedChecks=integrity.integrityChecks.filter(item=>!item.ok);
    reconciliationOk=reportPersistenceOk&&expected!==null&&expected===observed&&integrity.integrityStatus==="cohérent";
    reconciliationDetail=reconciliationOk?"Lot "+batchId+" : "+expected+" tâche(s) annoncée(s), "+observed+" identifiant(s) unique(s), bilan sauvegardé.":"Lot "+batchId+" : "+(expected===null?"nombre de tâches attendu absent":expected+" tâche(s) attendue(s) contre "+observed+" identifiant(s) dans le manifeste")+". "+failedChecks.map(item=>item.label+" ("+item.actual+"/"+item.expected+")").join(" ; ")+(reportPersistenceOk?"":" ; sauvegarde du bilan impossible")+".";
    if(!reconciliationOk)details.push(reconciliationDetail);
   }
  }
 }catch(error){databaseAvailable=false;details.push(String(error?.message||error));}
 const report=calculateBatchReanalysisReadiness({candidateCount:candidates.length,keyAvailable,databaseAvailable,missingJobs,unreadablePdfs,storageWritable,freeBytes,reconciliationOk,reconciliationDetail});
 batchReanalysisPreflight={signature:batchReanalysisSignature(candidates),report,checkedAt:Date.now()};
 const panel=$("#batchReanalysisPreflight");
 if(panel){
  panel.innerHTML='<div class="preflight-heading"><b>'+(report.ready?'Contrôle terminé : prêt pour la réanalyse':'Contrôle terminé : réanalyse bloquée')+'</b><span class="batch-status '+(report.ready?'is-done':'is-warning')+'">'+(report.ready?'Tous les contrôles sont verts':'Corrige les points signalés')+'</span></div><ul class="preflight-checks">'+report.checks.map(item=>'<li class="'+(item.ok?'is-ok':'is-failed')+'"><span>'+(item.ok?'✓':'!')+'</span><div><b>'+escapeHTML(item.label)+'</b><small>'+escapeHTML(item.detail)+'</small></div></li>').join("")+'</ul>'+(details.length?'<details><summary>Détails techniques</summary><ul>'+details.map(item=>'<li>'+escapeHTML(item)+'</li>').join("")+'</ul></details>':'')+'<small>Contrôle effectué le '+new Date(batchReanalysisPreflight.checkedAt).toLocaleString("fr-FR")+'. Il ne modifie ni les fiches ni les médias.</small>';
 }
 $("#reanalyzeAllBatchPdfsBtn").disabled=!report.ready;
 $("#batchProgress").textContent=report.ready?"Contrôle préalable réussi : "+candidates.length+" PDF lisibles et sauvegardés. Tu peux lancer la réanalyse.":"Réanalyse non lancée : un ou plusieurs contrôles préalables ont échoué.";
 return report;
}
async function saveJobsAtomically(items){
 return new Promise((resolve,reject)=>{
  let settled=false,transaction;
  const fail=error=>{if(settled)return;settled=true;reject(error||new Error("Sauvegarde groupée impossible."));};
  try{transaction=db.transaction(JOB_STORE,"readwrite");const store=transaction.objectStore(JOB_STORE);for(const item of items)store.put(item);}
  catch(error){fail(error);return;}
  transaction.oncomplete=()=>{if(settled)return;settled=true;resolve(true);};
  transaction.onerror=()=>fail(transaction.error);
  transaction.onabort=()=>fail(transaction.error||new Error("Sauvegarde groupée annulée."));
 });
}
async function reanalyzeAllBatchPdfs(){
 if(batchAnalysisRunning){toast("Mets d’abord l’analyse en pause.");return;}
 const candidates=batchQueue.filter(q=>!q.imported&&q.pdf&&!q.pdfAmbiguous),signature=batchReanalysisSignature(candidates);
 if(!batchReanalysisPreflight?.report?.ready||batchReanalysisPreflight.signature!==signature){toast("Lance d’abord « Vérifier avant réanalyse » ; le contrôle est obligatoire.");await verifyBatchReanalysisReady();return;}
 if(!confirm("Contrôle préalable réussi. Relancer Gemini sur "+candidates.length+" PDF ?\n\nLes champs des fiches en attente pourront être actualisés. Une copie de leur contenu actuel sera conservée pour permettre une restauration. Les vidéos et fiches déjà intégrées ne seront pas réimportées."))return;
 const now=Date.now(),updates=candidates.map(q=>({...q,parsedBeforeReanalysis:q.parsed?JSON.parse(JSON.stringify(q.parsed)):null,aiResultBeforeReanalysis:q.aiResult||null,geminiAnalysisStatus:"pending",geminiAnalysisError:"",geminiReanalysisRequestedAt:now}));
 try{await saveJobsAtomically(updates);for(let i=0;i<candidates.length;i++)Object.assign(candidates[i],updates[i]);}
 catch(error){batchReanalysisPreflight=null;toast("Impossible de sauvegarder la préparation. Aucun PDF n’a été envoyé à Gemini.");$("#batchProgress").textContent="Réanalyse annulée : sauvegarde préalable impossible. Les données existantes sont conservées. "+String(error?.message||error);return;}
 await renderBatchPreview();
 $("#batchProgress").textContent="Préparation enregistrée : "+candidates.length+" PDF. Démarrage de l’analyse Gemini…";
 await analyzeBatchPdfWithGemini();
}
function isGeminiQuotaError(error){return /\b429\b|quota|rate.?limit|resource_exhausted/i.test(String(error?.message||error||""));}
async function analyzeBatchPdfWithGemini(onlyJobId=null){
 if(batchAnalysisRunning)return;const key=localStorage.getItem('wukong-gemini-api-key')||'';if(!key){toast('Configure d’abord la clé Gemini dans les paramètres généraux.');openSettings();return;}
 const chosen=batchQueue.filter(q=>!q.imported&&q.pdf&&!q.pdfAmbiguous&&q.geminiAnalysisStatus!=='done'&&(!onlyJobId||q.id===onlyJobId));if(!chosen.length){toast(onlyJobId?'Cet import ne possède pas de PDF analysable en attente.':'Aucun PDF en attente d’analyse Gemini.');return;}
 batchAnalysisRunning=true;batchAnalysisPauseRequested=false;await renderBatchPreview();let errors=0,processed=0,quotaLimited=false;
 try{for(let i=0;i<chosen.length;i++){if(batchAnalysisPauseRequested)break;const q=chosen[i],row=$('#batchPreview').querySelector('[data-batch-row="'+q.id+'"]'),status=row?.querySelector('[data-batch-status="'+q.id+'"]');if(q.kind==="orphan-pdf")q.parsed=q.parsed||{name:suggestOrphanPdfTitle(q.pdf?.name||""),category:"",description:"",steps:"",objectives:"",technicalCues:"",commonMistakes:"",equipment:"",chinese:"",pinyin:"",hasMartial:false};q.geminiAnalysisStatus='running';q.geminiAnalysisError='';await saveJob(q);$('#batchProgress').textContent='Analyse Gemini '+(i+1)+'/'+chosen.length+' : '+(q.pdf?.name||q.video?.name)+' — la vidéo n’est jamais envoyée.';
  try{const pdfFile=await loadChunkedFile(q.pdf),data=await analyzePdfWithGemini(pdfFile,key);applyPdfAI(q,data);q.duplicateReviewed=false;q.duplicateReview=null;q.duplicateAccepted=false;q.geminiAnalysisStatus='done';q.geminiAnalysisAt=Date.now();processed++;if(status)status.textContent='Analyse Gemini terminée. Vérifie et corrige la fiche avant validation.';const set=(field,value)=>{const el=row?.querySelector('[data-edit-'+field+'="'+q.id+'"]');if(el&&value!==undefined&&value!==null)el.value=value;};for(const field of ['name','chinese','pinyin','description','steps','objectives','technicalCues','commonMistakes','equipment'])set(field,q.parsed[field]);if(q.parsed.category){const cat=row?.querySelector('[data-edit-category="'+q.id+'"]');if(cat)cat.value=q.parsed.category;}}
  catch(error){errors++;q.geminiAnalysisStatus='error';q.geminiAnalysisError=String(error?.message||error);if(isGeminiQuotaError(q.geminiAnalysisError)){quotaLimited=true;batchAnalysisPauseRequested=true;}if(status)status.textContent='Erreur Gemini : '+q.geminiAnalysisError+' · tu pourras reprendre cette fiche.';}
  await saveJob(q);await renderBatchPreview();if(quotaLimited)break;
 }}finally{batchAnalysisRunning=false;const pending=batchQueue.filter(q=>!q.imported&&q.pdf&&!q.pdfAmbiguous&&q.geminiAnalysisStatus!=='done').length;$('#batchProgress').textContent=quotaLimited?'Analyse arrêtée automatiquement : quota Gemini atteint (HTTP 429). '+pending+' PDF restent en attente ; réessaie après le délai indiqué par Google.':batchAnalysisPauseRequested?'Analyse mise en pause. '+pending+' PDF restent à traiter ; tu peux reprendre plus tard.':'Analyse Gemini terminée pour '+processed+' PDF · '+errors+' erreur(s) · '+pending+' restant(s).';batchAnalysisPauseRequested=false;await renderBatchPreview();}
}
function pauseBatchGeminiAnalysis(){if(!batchAnalysisRunning)return;batchAnalysisPauseRequested=true;$('#batchProgress').textContent='Pause demandée : l’analyse en cours se termine, puis la progression sera sauvegardée.';}
async function scanBatchDuplicates(){if(batchAnalysisRunning){toast('Attends la fin ou mets en pause l’analyse Gemini avant le contrôle des doublons.');return;}const candidates=batchQueue.filter(q=>q.kind!=='orphan-pdf'&&!q.imported&&q.video);if(!candidates.length){toast('Aucune fiche à contrôler.');return;}const existing=(await allTech()).filter(t=>!t.archivedAt);let checked=0;for(const q of candidates){$('#batchProgress').textContent='Contrôle des doublons '+(++checked)+'/'+candidates.length+' : '+q.video.name;const matches=[],title=normalizeSearchText(q.parsed?.name||'');if(title)for(const t of existing)if(normalizeSearchText(t.name)===title)matches.push({type:'titre identique',id:t.id,name:t.name});if(title)for(const other of candidates)if(other.id!==q.id&&normalizeSearchText(other.parsed?.name||'')===title&&!matches.some(m=>String(m.id)===String(other.id)))matches.push({type:'titre identique dans le lot',id:other.id,name:cleanTechniqueTitle(other.parsed?.name)||other.video?.name||'Fiche du lot'});for(const other of candidates)if(other.id!==q.id&&normalizeSearchText(other.video?.name||'')===normalizeSearchText(q.video?.name||'')&&Number(other.video?.size)===Number(q.video?.size)&&!matches.some(m=>String(m.id)===String(other.id)))matches.push({type:'nom et taille vidéo identiques dans le lot',id:other.id,name:other.video?.name||'Vidéo du lot'});try{const video=await loadChunkedFile(q.video),candidate={...q.parsed,id:'review-'+q.id,name:cleanTechniqueTitle(q.parsed?.name)||'',category:q.parsed?.category||'',categories:q.parsed?.category?[q.parsed.category]:[],media:[]};const exact=await findExistingVideoByIdentity(existing,video);if(exact&&!matches.some(m=>String(m.id)===String(exact.id)))matches.push({type:'vidéo identique',id:exact.id,name:exact.name});const similar=findSimilarTechnique(existing,candidate,video);if(similar&&!matches.some(m=>String(m.id)===String(similar.item.id)))matches.push({type:similar.reason||'fiche similaire',id:similar.item.id,name:similar.item.name});}catch(error){matches.push({type:'contrôle incomplet',id:'',name:String(error?.message||error)});}q.duplicateReview={checkedAt:Date.now(),matches};q.duplicateReviewed=!matches.some(m=>m.type==='contrôle incomplet');q.duplicateAccepted=!matches.length;await saveJob(q);}await renderBatchPreview();$('#batchProgress').textContent='Contrôle terminé : '+candidates.length+' fiche(s) examinée(s). Les doublons potentiels sont signalés pour décision avant validation.';}
function updateBatchReviewOnEdit(q){q.duplicateReviewed=false;q.duplicateReview=null;q.duplicateAccepted=false;}
async function findExistingPdfByContent(items,file){if(!file||!Number(file.size))return null;for(const technique of items){for(const media of technique.media||[]){const isPdf=(media.type||"").toLowerCase().includes("pdf")||/\.pdf$/i.test(media.name||"");if(!isPdf||!media.blob||Number(media.blob.size)!==Number(file.size))continue;if(await blobsHaveSameContent(media.blob,file))return technique;}}return null;}
async function findExistingVideoByIdentity(items,file){if(!file||!Number(file.size))return null;for(const technique of items){if(technique.archivedAt)continue;for(const media of technique.media||[]){const isVideo=(media.role||"").includes("video")||(media.type||"").toLowerCase().startsWith("video/");if(!isVideo||!media.blob||Number(media.blob.size)!==Number(file.size))continue;if(await blobsHaveSameContent(media.blob,file))return technique;}}return null;}
async function commitImportedQueueItem(q,technique=null,reportResult=null){
 const storageFiles=q._storageFiles||null,queueItem=q._queueItem||null,extraPdfMetas=Array.isArray(storageFiles?.pdfs)?storageFiles.pdfs.slice():Array.isArray(q.pdfs)?q.pdfs.filter(meta=>meta?.chunked):[],next={...q,...(storageFiles||{}),cleanupMetas:extraPdfMetas,imported:true,importResultStatus:reportResult?.status||"saved",importResultLabel:reportResult?.label||"Fiche enregistrée",importedTechniqueId:technique?.id||q.attachedTo||null,updatedAt:Date.now()};
 delete next._storageFiles;delete next._queueItem;delete next.pdfs;
 await new Promise((resolve,reject)=>{let settled=false;const stores=technique?[STORE,JOB_STORE]:[JOB_STORE],transaction=db.transaction(stores,"readwrite"),fail=error=>{if(settled)return;settled=true;reject(error||new Error("Enregistrement de la file impossible."));};if(technique)transaction.objectStore(STORE).put(technique);transaction.objectStore(JOB_STORE).put(next);transaction.oncomplete=()=>{if(settled)return;settled=true;resolve();};transaction.onerror=()=>fail(transaction.error);transaction.onabort=()=>fail(transaction.error||new Error("Transaction d’import annulée."));});
 delete q._storageFiles;delete q._queueItem;delete q.pdfs;Object.assign(q,next);if(queueItem)Object.assign(queueItem,next);
 const cleaned=await cleanupImportedQueueChunks(q,extraPdfMetas);q.cleanupPending=!cleaned;
 if(!cleaned){try{await saveJob(q);}catch(error){console.warn("Nettoyage en attente ; les métadonnées initiales restent dans IndexedDB.",error);}console.warn("Fiche enregistrée ; le marqueur de reprise est conservé jusqu’au nettoyage complet des médias temporaires.");}
 // Le marqueur imported reste dans IndexedDB jusqu’à la sauvegarde du résultat dans le bilan local.
 // En cas de fermeture brutale entre les deux opérations, restoreBatchQueue pourra reconstruire le résultat.
 return q;
}
let lastBatchImportReportReadIssue=null;
function loadLastBatchImportReport(){lastBatchImportReportReadIssue=null;const raw=localStorage.getItem("wukong-last-batch-import-report");if(raw===null)return null;try{const value=JSON.parse(raw);if(value!==null&&(typeof value!=="object"||Array.isArray(value))){lastBatchImportReportReadIssue="Le dernier bilan d’import possède un format invalide. Les données brutes sont conservées ; aucune sauvegarde ne doit les remplacer.";return null;}return value;}catch(error){lastBatchImportReportReadIssue="Le dernier bilan d’import est illisible ("+(error?.message||"JSON invalide")+"). Les données brutes sont conservées ; aucune sauvegarde ne doit les remplacer.";return null;}}
let batchImportHistoryReadIssue=null;
function loadBatchImportHistory(){batchImportHistoryReadIssue=null;const raw=localStorage.getItem("wukong-batch-import-history-v1");if(raw===null)return [];try{const value=JSON.parse(raw);if(!Array.isArray(value)){batchImportHistoryReadIssue="Le format de l’historique des imports est invalide. Les données brutes sont conservées ; aucune sauvegarde ne doit les remplacer.";return [];}return value;}catch(error){batchImportHistoryReadIssue="L’historique des imports est illisible ("+(error?.message||"JSON invalide")+"). Les données brutes sont conservées ; aucune sauvegarde ne doit les remplacer.";return [];}}
function validatePreparedBatchManifest(files,queue,sourceIds){
 const manifest=buildBatchSourceManifest(files,queue,sourceIds),taskIds=queue.map(item=>String(item.id)),uniqueTaskIds=new Set(taskIds),sourceKeys=files.map(file=>sourceIds.get(file)).filter(Boolean),uniqueSourceKeys=new Set(sourceKeys),referencedTaskIds=new Set(manifest.flatMap(file=>[...(file.queueItemIds||[]),...(file.candidateQueueItemIds||[])]).map(String)),missingTaskIds=taskIds.filter(id=>!referencedTaskIds.has(id)),unknownTaskIds=[...referencedTaskIds].filter(id=>!uniqueTaskIds.has(id)),missingSourceIds=files.filter(file=>!sourceIds.get(file)).map(file=>file.name||"Fichier sans nom");
 const problems=[];
 if(manifest.length!==files.length)problems.push("Manifeste incomplet : "+manifest.length+"/"+files.length+" sources.");
 if(uniqueSourceKeys.size!==sourceKeys.length)problems.push("Identifiants de sources dupliqués.");
 if(uniqueTaskIds.size!==taskIds.length)problems.push("Identifiants de tâches dupliqués.");
 if(missingSourceIds.length)problems.push(missingSourceIds.length+" source(s) sans identifiant.");
 if(missingTaskIds.length)problems.push(missingTaskIds.length+" tâche(s) sans source associée.");
 if(unknownTaskIds.length)problems.push(unknownTaskIds.length+" association(s) vers une tâche inexistante.");
 if(problems.length)throw new Error("Contrôle préalable du ZIP refusé : "+problems.join(" ")+" L’ancien import reste conservé ; aucun nouveau lot n’a été activé.");
 return manifest;
}
function buildBatchSourceManifest(files,queue,sourceIds){return files.map(file=>{const id=sourceIds.get(file),jobs=queue.filter(item=>(item.sourceIds||[]).includes(id)),candidates=queue.filter(item=>(item.pdfCandidates||[]).some(candidate=>candidate.sourceId===id)),name=String(file.name||"Fichier"),type=String(file.type||""),kind=type.startsWith("video/")||/\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i.test(name)?"video":type==="application/pdf"||/\.pdf$/i.test(name)?"pdf":/\.(txt|md|json|csv|srt|vtt)$/i.test(name)?"descriptif":"autre",associations=jobs.map(job=>({queueItemId:job.id,role:job.video&&job.sourceIds?.includes(id)&&job.video.name===name?"video":job.pdf&&job.sourceIds?.includes(id)?"pdf":job.descriptor&&job.sourceIds?.includes(id)?"descriptif":"shared-source"})),candidateQueueItemIds=candidates.map(job=>job.id),rawPath=String(file.webkitRelativePath||file.name||"Fichier").replace(/\\/g,"/"),archiveName=String(file.wukongArchiveName||""),relativePath=archiveName&&rawPath.startsWith(archiveName+"/")?rawPath.slice(archiveName.length+1):rawPath;return{id,name,type,size:Number(file.size||0),kind,relativePath,archiveName:archiveName||null,queueItemId:jobs[0]?.id||null,queueItemIds:jobs.map(job=>job.id),associations,candidateQueueItemIds,status:jobs.length?"associated":candidates.length?"candidate":"unassigned",result:null};});}
function mergeBatchReportEntries(previous=[],incoming=[]){
 const merged=[],indexes=new Map();
 for(const entry of [...(Array.isArray(previous)?previous:[]),...(Array.isArray(incoming)?incoming:[])]){
  if(!entry||typeof entry!=="object"){merged.push(entry);continue;}
  const id=entry.id===null||entry.id===undefined?"":String(entry.id);
  if(!id){merged.push(entry);continue;}
  if(indexes.has(id)){const index=indexes.get(id);merged[index]={...merged[index],...entry};}
  else{indexes.set(id,merged.length);merged.push(entry);}
 }
 return merged;
}
function persistBatchImportReport(report){
 const lastKey="wukong-last-batch-import-report",historyKey="wukong-batch-import-history-v1";let previousLast=null,previousHistory=null,snapshotReady=false;
 try{
  previousLast=localStorage.getItem(lastKey);previousHistory=localStorage.getItem(historyKey);snapshotReady=true;
  if(previousLast!==null){const parsedLast=JSON.parse(previousLast);if(parsedLast!==null&&(typeof parsedLast!=="object"||Array.isArray(parsedLast)))throw new Error("Dernier bilan d’import illisible : format inattendu. Les bilans existants sont conservés.");}
  let history=[];
  if(previousHistory!==null){const parsedHistory=JSON.parse(previousHistory);if(!Array.isArray(parsedHistory))throw new Error("Historique des imports illisible : format inattendu. Les bilans existants sont conservés.");history=parsedHistory;}
  const index=history.findIndex(item=>String(item.batchId)===String(report.batchId));
  let savedReport=report;
  if(index>=0){
   const previous=history[index];
   savedReport={...previous,...report,results:mergeBatchReportEntries(previous.results,report.results),manifest:mergeBatchReportEntries(previous.manifest,report.manifest)};
   history[index]=savedReport;
  }else history.push(savedReport);
  history.sort((a,b)=>(a.createdAt||a.updatedAt||0)-(b.createdAt||b.updatedAt||0));
  localStorage.setItem(historyKey,JSON.stringify(history));
  localStorage.setItem(lastKey,JSON.stringify(savedReport));
  return true;
 }catch(error){
  if(snapshotReady){try{if(previousHistory===null)localStorage.removeItem(historyKey);else localStorage.setItem(historyKey,previousHistory);if(previousLast===null)localStorage.removeItem(lastKey);else localStorage.setItem(lastKey,previousLast);}catch(rollbackError){console.warn("Restauration du bilan précédent impossible ; vérifie le diagnostic local.",rollbackError);}}
  console.warn("Bilan d’import non sauvegardé localement ; les anciennes données de bilan sont restaurées autant que possible.",error);return false;
 }
}
function calculateBatchIntegrity({report,batchJobs=[],results=[],reportPersistenceOk=false}){
 const manifest=Array.isArray(report?.manifest)?report.manifest:[];
 const manifestSourceIds=manifest.map(file=>file?.id),validManifestSourceIds=manifestSourceIds.filter(id=>id!==null&&id!==undefined&&String(id).trim()!=="").map(String),uniqueManifestSourceIds=new Set(validManifestSourceIds);
 const invalidManifestSourceIds=manifestSourceIds.length-validManifestSourceIds.length,duplicateManifestSourceIds=validManifestSourceIds.length-uniqueManifestSourceIds.size;
 const manifestTaskIds=new Set(manifest.flatMap(file=>[...(Array.isArray(file.queueItemIds)?file.queueItemIds:[]),file.queueItemId,...(Array.isArray(file.candidateQueueItemIds)?file.candidateQueueItemIds:[])]).filter(id=>id!==null&&id!==undefined&&String(id).trim()!=="").map(String));
 const resultIds=results.map(item=>item?.id),resultTaskIds=new Set(resultIds.filter(id=>id!==null&&id!==undefined&&String(id).trim()!=="").map(String));
 const storedIds=batchJobs.map(job=>job?.id),storedTaskIds=new Set(storedIds.filter(id=>id!==null&&id!==undefined&&String(id).trim()!=="").map(String));
 const observedTaskIds=new Set([...manifestTaskIds,...resultTaskIds,...storedTaskIds]);
 const expectedQueueItems=report?.input?.queueItems!=null&&Number.isFinite(Number(report.input.queueItems))?Number(report.input.queueItems):null;
 const duplicateResultIds=results.length-resultTaskIds.size,duplicateStoredTaskIds=batchJobs.length-storedTaskIds.size;
 const invalidResultIds=resultIds.filter(id=>id===null||id===undefined||String(id).trim()==="").length;
 const invalidStoredTaskIds=storedIds.filter(id=>id===null||id===undefined||String(id).trim()==="").length;
 const unknownResultStatuses=results.filter(item=>![ "saved","duplicate","review","error"].includes(item?.status)).length;
 const unaccountedManifestTasks=[...manifestTaskIds].filter(id=>!resultTaskIds.has(id)&&!storedTaskIds.has(id));
 const unlinkedResultTasks=[...resultTaskIds].filter(id=>!manifestTaskIds.has(id));
 const unlinkedStoredTasks=[...storedTaskIds].filter(id=>!manifestTaskIds.has(id));
 const extracted=report?.input?.extracted;
 const manifestMissing=manifest.length===0&&(Number(extracted)>0||results.length>0||batchJobs.length>0||Number(report?.input?.queueItems)>0);
 const manifestMismatch=extracted!=null&&Number(extracted)!==manifest.length;
 const integrityChecks=[
  {key:"sources",label:"Fichiers sources extraits / manifeste",expected:extracted??null,actual:manifest.length,ok:!manifestMissing&&!manifestMismatch&&invalidManifestSourceIds===0&&duplicateManifestSourceIds===0,detail:manifestMissing?"Manifeste absent : la provenance des sources ou des résultats n’est pas démontrée.":manifestMismatch?"Le nombre de lignes du manifeste diffère du nombre de fichiers extraits.":invalidManifestSourceIds||duplicateManifestSourceIds?"Identifiants source absents : "+invalidManifestSourceIds+" ; identifiants source dupliqués : "+duplicateManifestSourceIds+".":"Chaque source possède un identifiant unique dans le manifeste."},
  {key:"tasks",label:"Éléments de file annoncés / tâches du manifeste",expected:expectedQueueItems,actual:manifestTaskIds.size,ok:expectedQueueItems==null||expectedQueueItems===manifestTaskIds.size,detail:"Les tâches sont comptées par identifiant unique du manifeste ; les associations multiples ne gonflent pas le total."},
  {key:"links",label:"Tâches sans source correspondante",expected:0,actual:unaccountedManifestTasks.length+unlinkedResultTasks.length+unlinkedStoredTasks.length,ok:unaccountedManifestTasks.length===0&&unlinkedResultTasks.length===0&&unlinkedStoredTasks.length===0,detail:"Détecte les tâches du manifeste introuvables, les résultats orphelins et les travaux stockés sans source."},
  {key:"duplicates",label:"Identifiants dupliqués ou invalides",expected:0,actual:duplicateResultIds+duplicateStoredTaskIds+invalidResultIds+invalidStoredTaskIds,ok:duplicateResultIds===0&&duplicateStoredTaskIds===0&&invalidResultIds===0&&invalidStoredTaskIds===0,detail:"Chaque résultat et travail doit posséder un identifiant unique et non vide."},
  {key:"statuses",label:"Statuts de résultat inconnus",expected:0,actual:unknownResultStatuses,ok:unknownResultStatuses===0,detail:"Les statuts attendus sont intégré, doublon, à vérifier ou erreur."},
  {key:"report",label:"Sauvegarde du bilan réconcilié",expected:1,actual:reportPersistenceOk?1:0,ok:reportPersistenceOk,detail:reportPersistenceOk?"Le manifeste réconcilié a été sauvegardé localement.":"La sauvegarde du bilan réconcilié a échoué."}
 ];
 return {manifestSourceIds:uniqueManifestSourceIds,invalidManifestSourceIds,duplicateManifestSourceIds,manifestTaskIds,resultTaskIds,storedTaskIds,observedTaskIds,expectedQueueItems,duplicateResultIds,duplicateStoredTaskIds,invalidResultIds,invalidStoredTaskIds,unknownResultStatuses,unaccountedManifestTasks,unlinkedResultTasks,unlinkedStoredTasks,manifestMissing,manifestMismatch,reportPersistenceOk,integrityChecks,integrityStatus:integrityChecks.every(item=>item.ok)?"cohérent":"à vérifier"};
}
async function reconcileLastBatchImport(){
 const report=loadLastBatchImportReport();if(!report){toast("Aucun bilan de lot à réconcilier sur cet appareil.");return;}
 const [jobs,techniques]=await Promise.all([allJobs(),allTech()]),batchJobs=jobs.filter(job=>job.batchId===report.batchId),results=Array.isArray(report.results)?report.results:[];
 const resultIds=new Set(results.map(item=>String(item.id))),pending=batchJobs.filter(job=>!job.imported&&job.state!=="retired"),unreported=pending.filter(job=>!resultIds.has(String(job.id))),references=results.filter(item=>item.techniqueId&&!techniques.some(t=>String(t.id)===String(item.techniqueId))),manifest=Array.isArray(report.manifest)?report.manifest:[],manifestAssigned=manifest.filter(item=>(item.queueItemIds||[]).length||item.queueItemId).length,manifestUnassigned=manifest.filter(item=>!(item.queueItemIds||[]).length&&!item.queueItemId&&!(item.candidateQueueItemIds||[]).length).length,count=status=>results.filter(item=>item.status===status).length;
 const jobsById=new Map(batchJobs.map(job=>[String(job.id),job])),resultsById=new Map(results.map(item=>[String(item.id),item]));
 const sourceRows=manifest.map(file=>{const ids=[...new Set((Array.isArray(file.queueItemIds)&&file.queueItemIds.length?file.queueItemIds:[file.queueItemId]).filter(Boolean).map(String))],associations=ids.map(key=>{const job=jobsById.get(key),result=resultsById.get(key),status=result?.status||job?.importResultStatus||(job?(job.imported?"marqueur-sans-résultat":"pending"):"travail-absent-sans-résultat");return{queueItemId:key,status,title:job?.parsed?.name||job?.video?.name||job?.pdf?.name||"Fiche sans titre"};}),statuses=associations.map(item=>item.status),status=!ids.length?(file.candidateQueueItemIds?.length?"candidate":file.result||"unassigned"):statuses.includes("error")?"error":statuses.includes("review")?"review":statuses.some(value=>["pending","marqueur-sans-résultat","travail-absent-sans-résultat"].includes(value))?"pending":statuses.every(value=>value==="duplicate")?"duplicate":statuses.every(value=>["saved","duplicate"].includes(value))?"saved":"pending";file.reconciledStatus=status;file.result=status;file.reconciledAssociations=associations;file.reconciledAt=Date.now();return{name:file.name||"Fichier sans nom",kind:file.kind||"autre",relativePath:file.relativePath??null,archiveName:file.archiveName??null,queueItemId:ids[0]||null,queueItemIds:ids,status,associations,candidateQueueItemIds:(file.candidateQueueItemIds||[]).map(id=>({id:String(id),title:jobsById.get(String(id))?.parsed?.name||jobsById.get(String(id))?.video?.name||jobsById.get(String(id))?.pdf?.name||"Élément sans titre"}))};});
 const manifestCompleted=sourceRows.filter(item=>["saved","duplicate"].includes(item.status)).length;
 const sourceCount=status=>sourceRows.filter(item=>item.status===status).length,sourceCounts={saved:sourceCount("saved"),duplicate:sourceCount("duplicate"),review:sourceCount("review"),error:sourceCount("error"),pending:sourceCount("pending"),candidate:sourceCount("candidate"),unassigned:sourceCount("unassigned"),unresolved:sourceCount("marqueur-sans-résultat")+sourceCount("travail-absent-sans-résultat")},sourceIssues=sourceRows.filter(item=>["review","error","pending","candidate","unassigned","marqueur-sans-résultat","travail-absent-sans-résultat"].includes(item.status));
 const integrity=calculateBatchIntegrity({report,batchJobs,results,reportPersistenceOk:persistBatchImportReport(report)}),{manifestTaskIds,resultTaskIds,storedTaskIds,observedTaskIds,expectedQueueItems,duplicateResultIds,duplicateStoredTaskIds,invalidResultIds,invalidStoredTaskIds,unknownResultStatuses,unaccountedManifestTasks,unlinkedResultTasks,unlinkedStoredTasks,manifestMissing,manifestMismatch,reportPersistenceOk,integrityChecks,integrityStatus}=integrity;
 
 const summary={batchId:report.batchId,generatedAt:new Date().toISOString(),input:report.input||{},jobsRemaining:batchJobs.length,pending:pending.length,unreported:unreported.length,saved:count("saved"),duplicates:count("duplicate"),review:count("review"),errors:count("error"),missingTechniqueReferences:references.length,manifestTotal:manifest.length,manifestAssigned,manifestUnassigned,manifestCompleted,sourceCounts,sourceIssues,sourceRows,manifestMissing,manifestMismatch,integrityChecks,integrityStatus,expectedQueueItems,observedQueueItems:manifestTaskIds.size,observedKnownQueueItems:observedTaskIds.size,duplicateResultIds,duplicateStoredTaskIds,invalidResultIds,invalidStoredTaskIds,unknownResultStatuses,unaccountedManifestTasks,unlinkedResultTasks,unlinkedStoredTasks,reportPersistenceOk,results:results.length,history:loadBatchImportHistory().filter(item=>item.batchId!==report.batchId).slice(-5).reverse().map(item=>({batchId:item.batchId,createdAt:item.createdAt||item.updatedAt||null,finishedAt:item.finishedAt||null,results:(item.results||[]).length})),unreportedItems:unreported.map(job=>({name:job.video?.name||job.pdf?.name||"Élément sans nom",state:job.state||"inconnu"})),missingReferences:references.map(item=>({file:item.file||"Fichier",techniqueId:item.techniqueId,status:item.status}))};
 const host=$("#batchReconciliation");if(!host)return;
 const allSources=summary.sourceRows.length?'<details><summary>Manifeste complet des fichiers sources ('+summary.sourceRows.length+')</summary><div class="batch-manifest-tools"><input type="search" data-manifest-search placeholder="Rechercher un fichier ou une fiche…" aria-label="Rechercher dans le manifeste"><select data-manifest-status aria-label="Filtrer par état"><option value="">Tous les états</option><option value="saved">Intégré</option><option value="duplicate">Doublon / complété</option><option value="review">À vérifier</option><option value="error">Erreur</option><option value="pending">En attente</option><option value="candidate">Candidat</option><option value="unassigned">Sans association</option></select><span data-manifest-visible>'+summary.sourceRows.length+' fichier(s) affiché(s)</span></div><ul class="batch-manifest-list">'+summary.sourceRows.map(x=>{const links=x.associations.map(a=>a.title+" ["+a.queueItemId+" · "+a.status+"]").join(" ; "),candidates=x.candidateQueueItemIds.map(a=>a.title+" ["+a.id+"]").join(" ; "),associationActions=x.associations.map(a=>'<button type="button" class="text-btn manifest-open-task" data-open-batch-job="'+escapeHTML(a.queueItemId)+'">Ouvrir la tâche : '+escapeHTML(a.title)+'</button>').join(""),candidateActions=x.candidateQueueItemIds.map(a=>'<button type="button" class="text-btn manifest-open-task" data-open-batch-job="'+escapeHTML(a.id)+'">Examiner le candidat : '+escapeHTML(a.title)+'</button>').join(""),search=[x.name,x.kind,x.status,links,candidates].join(" ").toLocaleLowerCase("fr");return '<li data-manifest-row data-manifest-status="'+escapeHTML(x.status)+'" data-manifest-search="'+escapeHTML(search)+'"><b>'+escapeHTML(x.name)+'</b> — '+escapeHTML(x.kind)+' · '+escapeHTML(x.status)+(links?" · fiches : "+escapeHTML(links):"")+(candidates?" · candidats : "+escapeHTML(candidates):"")+(associationActions||candidateActions?'<div class="manifest-task-actions">'+associationActions+candidateActions+'</div>':"")+"</li>";}).join("")+'</ul></details>':'<p>Aucun fichier source détaillé dans ce manifeste.</p>';
 const history=summary.history.length?'<details><summary>Lots précédents conservés ('+summary.history.length+')</summary><ul>'+summary.history.map(x=>'<li><b>'+escapeHTML(x.batchId)+'</b> · '+(x.createdAt?new Date(x.createdAt).toLocaleString("fr-FR"):"date inconnue")+' · '+x.results+' résultat(s) · '+(x.finishedAt?"terminé":"non terminé")+'</li>').join("")+'</ul></details>':'';
 const outstanding=summary.unreportedItems.length?'<details open><summary>En attente sans résultat ('+summary.unreportedItems.length+')</summary><ul>'+summary.unreportedItems.map(x=>'<li>'+escapeHTML(x.name)+' · '+escapeHTML(x.state)+'</li>').join("")+'</ul></details>':'';
 const missing=summary.missingReferences.length?'<details open><summary>Références de fiches à contrôler ('+summary.missingReferences.length+')</summary><ul>'+summary.missingReferences.map(x=>'<li>'+escapeHTML(x.file)+' · '+escapeHTML(x.techniqueId)+' · '+escapeHTML(x.status)+'</li>').join("")+'</ul></details>':'';
 const integrityHtml='<section class="batch-integrity-panel '+(summary.integrityStatus==="cohérent"?"is-ok":"is-warning")+'"><div class="batch-integrity-heading"><b>Contrôle de cohérence des compteurs</b><strong>'+escapeHTML(summary.integrityStatus)+'</strong></div><div class="batch-integrity-metrics"><span><b>'+(summary.input.extracted??"—")+'</b> sources annoncées</span><span><b>'+summary.manifestTotal+'</b> sources dans le manifeste</span><span><b>'+(summary.expectedQueueItems??"—")+'</b> éléments de file annoncés</span><span><b>'+summary.observedQueueItems+'</b> éléments retrouvés</span><span><b>'+summary.results+'</b> résultats enregistrés</span><span><b>'+summary.jobsRemaining+'</b> travaux encore stockés</span></div><ul>'+summary.integrityChecks.map(item=>'<li class="'+(item.ok?"check-ok":"check-warning")+'"><span>'+(item.ok?"✓":"⚠")+' '+escapeHTML(item.label)+'</span><b>'+item.actual+' / '+(item.expected??"non renseigné")+'</b><small>'+escapeHTML(item.detail)+'</small></li>').join("")+'</ul><small>Les éléments sont comptés par identifiant de tâche unique : un fichier partagé entre plusieurs fiches n’est pas compté deux fois comme tâche. Un écart est signalé, jamais corrigé par suppression.</small></section>';host.innerHTML=integrityHtml+'<div class="batch-reconciliation-summary"><b>Réconciliation du lot</b><span>Fichiers extraits : '+(summary.input.extracted??"—")+' · éléments de file annoncés : '+(summary.input.queueItems??"—")+'</span><div class="batch-report-grid"><span><strong>'+summary.jobsRemaining+'</strong> travaux encore stockés</span><span><strong>'+summary.pending+'</strong> encore en attente</span><span><strong>'+summary.saved+'</strong> nouvelles fiches</span><span><strong>'+summary.duplicates+'</strong> doublons / compléments</span><span><strong>'+summary.review+'</strong> à vérifier</span><span><strong>'+summary.errors+'</strong> erreurs réelles</span><span><strong>'+summary.unreported+'</strong> attente sans résultat</span><span><strong>'+summary.missingTechniqueReferences+'</strong> références à contrôler</span><span><strong>'+summary.manifestTotal+'</strong> sources tracées</span><span><strong>'+summary.manifestAssigned+'</strong> associées</span><span><strong>'+summary.manifestUnassigned+'</strong> sans association</span><span><strong>'+summary.manifestCompleted+'</strong> intégrées / complétées</span><span><strong>'+summary.sourceCounts.saved+'</strong> sources intégrées</span><span><strong>'+summary.sourceCounts.duplicate+'</strong> sources doublons / complétées</span><span><strong>'+summary.sourceCounts.review+'</strong> sources à vérifier</span><span><strong>'+summary.sourceCounts.error+'</strong> sources en erreur</span><span><strong>'+summary.sourceCounts.pending+'</strong> sources en attente</span><span><strong>'+summary.sourceCounts.candidate+'</strong> PDF candidats à confirmer</span><span><strong>'+summary.sourceCounts.unassigned+'</strong> sources sans association</span><span><strong>'+summary.sourceCounts.unresolved+'</strong> sources au résultat introuvable</span></div><p>Le manifeste suit chaque fichier source séparément, même lorsque plusieurs fichiers sont regroupés dans un seul élément de file. Les fichiers sans association restent comptabilisés.</p><p>Le nombre de fichiers extraits et celui des éléments de file sont différents : un élément peut regrouper une vidéo, un PDF et un descriptif. Les travaux terminés peuvent quitter la file après sauvegarde ; leur résultat reste dans le bilan.</p>'+(summary.manifestMismatch?'<p class="reconciliation-warning">Attention : '+summary.manifestTotal+' source(s) tracée(s) pour '+(summary.input.extracted??"un nombre inconnu")+' fichier(s) annoncé(s) extraits. Vérifie le manifeste avant de conclure.</p>':'')+(summary.sourceIssues.length?'<details open><summary>Sources à examiner ('+summary.sourceIssues.length+')</summary><ul>'+summary.sourceIssues.map(x=>'<li>'+escapeHTML(x.name)+' — '+escapeHTML(x.status)+' · '+escapeHTML(x.kind)+'</li>').join("")+'</ul></details>':'')+allSources+outstanding+missing+history+'<div class="reconciliation-export-actions"><button type="button" class="secondary-btn" data-export-batch-reconciliation>Exporter la réconciliation (JSON)</button><button type="button" class="secondary-btn" data-export-batch-manifest-csv>Exporter le manifeste (CSV)</button></div></div>';
 const manifestSearch=host.querySelector("[data-manifest-search]"),manifestStatus=host.querySelector("[data-manifest-status]"),manifestVisible=host.querySelector("[data-manifest-visible]");
 const applyManifestFilter=()=>{const query=(manifestSearch?.value||"").trim().toLocaleLowerCase("fr"),status=manifestStatus?.value||"";let visible=0;host.querySelectorAll("[data-manifest-row]").forEach(row=>{const show=(!query||(row.dataset.manifestSearch||"").includes(query))&&(!status||row.dataset.manifestStatus===status);row.hidden=!show;if(show)visible++;});if(manifestVisible)manifestVisible.textContent=visible+" fichier(s) affiché(s)";};
 manifestSearch?.addEventListener("input",applyManifestFilter);manifestStatus?.addEventListener("change",applyManifestFilter);
 host.dataset.reconciliation=JSON.stringify(summary);toast("Réconciliation terminée : "+summary.pending+" en attente, "+summary.unreported+" sans résultat.");
}
function exportBatchReconciliation(){const host=$("#batchReconciliation"),raw=host?.dataset.reconciliation;if(!raw){toast("Lance d’abord la réconciliation.");return;}const data=JSON.parse(raw);downloadBlob(new Blob([JSON.stringify({application:"Wukong",version:"10.183",reconciliation:data},null,2)],{type:"application/json"}),"wukong-reconciliation-"+new Date().toISOString().slice(0,10)+".json");}
function exportBatchSourceManifestCsv(){
 const report=loadLastBatchImportReport(),manifest=Array.isArray(report?.manifest)?report.manifest:null;if(!manifest){toast("Ce lot ne possède pas de manifeste détaillé. Prépare un nouveau lot avec la V10.110 ou ultérieure.");return;}
 const resultsById=new Map((report.results||[]).map(item=>[String(item.id),item]));
 const columns=["Fichier source","Type MIME","Taille (octets)","Nature","Chemin relatif","Archive source","Tâche principale","Toutes les tâches associées","Candidats à vérifier","Détail des résultats associés","Statut du manifeste","Statut réconcilié","Détail"];
 const cell=value=>'"'+String(value??"").replace(/"/g,'""')+'"';
 const lines=[columns,...manifest.map(item=>{const ids=[...new Set((item.queueItemIds||[item.queueItemId]).filter(Boolean).map(String))],associations=ids.map(id=>{const result=resultsById.get(id);return id+" : "+(result?.status||"en attente")+(result?.label?" ("+result.label+")":"");});return[item.name,item.type,item.size,item.kind,item.relativePath??"",item.archiveName??"",item.queueItemId,ids.join(" | "),(item.candidateQueueItemIds||[]).join(" | "),associations.join(" | "),item.status,item.reconciledStatus||"",item.resultLabel||item.result||""];})].map(row=>row.map(cell).join(";")).join("\r\n");
 const bytes=new Uint8Array([0xef,0xbb,0xbf]),blob=new Blob([bytes,lines],{type:"text/csv;charset=utf-8"});
 downloadBlob(blob,"wukong-manifeste-import-"+new Date().toISOString().slice(0,10)+".csv");
}
function renderBatchImportReport(report,pending=0){
 const host=$("#batchImportReport");if(!host||!report)return;
 const results=Array.isArray(report.results)?report.results:[];
 const count=status=>results.filter(item=>item.status===status).length;
 const analyzedIds=new Set(results.filter(item=>item.analyzed).map(item=>item.id)),analyzed=analyzedIds.size+batchQueue.filter(item=>item.geminiAnalysisStatus==="done"&&!analyzedIds.has(item.id)).length;
 const review=count("review"),errors=count("error"),created=count("saved"),duplicates=count("duplicate");
 host.hidden=false;
 const orphanPdfCount=report.input?.orphanPdfItems??report.manifest?.filter(file=>file.kind==="pdf"&&!(file.queueItemIds?.length||file.queueItemId)&&!(file.candidateQueueItemIds?.length)).length??0,candidatePdfCount=report.manifest?.filter(file=>file.kind==="pdf"&&(file.candidateQueueItemIds?.length||false)&&!(file.queueItemIds?.length||file.queueItemId)).length??0;
 host.innerHTML='<b>Bilan du lot · '+escapeHTML(report.batchId||"import")+'</b><div class="batch-report-grid"><span><strong>'+(report.input?.extracted??report.extracted??"—")+'</strong> fichiers extraits</span><span><strong>'+(report.input?.queueItems??"—")+'</strong> éléments dans la file</span><span><strong>'+(report.input?.videoQueueItems??report.manifest?.filter(file=>file.kind==="video").length??"—")+'</strong> vidéos à intégrer</span><span><strong>'+orphanPdfCount+'</strong> PDF isolés à rattacher</span><span><strong>'+candidatePdfCount+'</strong> PDF candidats à confirmer</span><span><strong>'+analyzed+'</strong> PDF analysés par Gemini</span><span><strong>'+created+'</strong> nouvelles fiches</span><span><strong>'+duplicates+'</strong> doublons / fiches complétées</span><span><strong>'+review+'</strong> à vérifier</span><span><strong>'+errors+'</strong> erreurs réelles</span><span><strong>'+pending+'</strong> en attente</span></div>';
 const last=results.slice(-8).map(item=>'<li><b>'+escapeHTML(item.file||"Fichier")+'</b> — '+escapeHTML(item.label||item.status)+'</li>').join("");
 if(last)host.innerHTML+='<details><summary>Derniers résultats ('+results.length+')</summary><ul>'+last+'</ul></details>';
}
async function importBatch(){
 const chosen=batchQueue.filter(q=>q.kind!=="orphan-pdf"&&!q.imported&&$("#batchPreview").querySelector('[data-batch="'+q.id+'"]')?.checked);if(!chosen.length){toast("Aucun élément restant sélectionné");return;}if(chosen.some(q=>!q.duplicateReviewed)){toast("Lance d’abord « Vérifier les doublons » après tes corrections.");return;}if(chosen.some(q=>q.duplicateReview?.matches?.length&&!q.duplicateAccepted)){toast("Examine et confirme les doublons potentiels signalés avant l’intégration.");return;}
 if(!confirm("Valider et intégrer "+chosen.length+" fiche(s) après vérification des titres, champs et doublons ? Les vidéos ne seront jamais envoyées à Gemini."))return;
 const existing=await allTech();let added=0,duplicates=0,errors=0,storageBlocked=false;const btn=$("#importBatchBtn");btn.disabled=true;
 const batchId=chosen[0].batchId||("legacy-"+Date.now()),storedReport=loadLastBatchImportReport();
 const report=storedReport?.batchId===batchId?storedReport:{batchId,input:chosen[0].batchInputCounts||{extracted:batchQueue.length},results:[]};
 const recordImportResult=async(item,status,label,technique=null)=>{const entry={id:item.id,file:item.video?.name||item.pdf?.name||"Élément sans nom",status,label,analyzed:item.geminiAnalysisStatus==="done",at:Date.now(),techniqueId:technique?.id||item.attachedTo||null};const index=report.results.findIndex(x=>x.id===item.id);if(index>=0)report.results[index]=entry;else report.results.push(entry);for(const sourceId of item.sourceIds||[]){const source=report.manifest?.find(file=>file.id===sourceId);if(source){source.result=status;source.resultLabel=label;source.updatedAt=Date.now();}}report.updatedAt=Date.now();const reportSaved=persistBatchImportReport(report);renderBatchImportReport(report,batchQueue.filter(x=>!x.imported&&x.kind!=="orphan-pdf").length);if(!reportSaved){storageBlocked=true;console.warn("Import suspendu : le bilan local n’a pas pu être sauvegardé. Les marqueurs et fichiers non traités sont conservés.",item.id);}const terminalStatus=status==="saved"||status==="duplicate";if(!terminalStatus){console.info("Élément en erreur ou à vérifier conservé dans la file pour une nouvelle tentative.",item.id,status);}else if(reportSaved&&!item.cleanupPending){try{await deleteJob(item.id);batchQueue=batchQueue.filter(x=>x.id!==item.id);}catch(error){console.warn("Résultat enregistré ; le marqueur importé sera nettoyé au prochain démarrage.",error);}}else if(item.cleanupPending)console.warn("Résultat enregistré ; le marqueur est conservé car des morceaux temporaires restent à nettoyer.");else console.warn("Bilan non sauvegardé : le marqueur importé reste dans IndexedDB pour une reprise ultérieure.");};
 for(let i=0;i<chosen.length&&!storageBlocked;i++){const queueItem=chosen[i],q={...queueItem,video:queueItem.video,pdf:queueItem.pdf,descriptor:queueItem.descriptor};q._queueItem=queueItem;q._storageFiles={video:queueItem.video,pdf:queueItem.pdf,descriptor:queueItem.descriptor,pdfs:queueItem.pdfs||[]};const row=$("#batchPreview").querySelector('[data-batch-row="'+q.id+'"]'),read=key=>{const el=row?.querySelector('[data-edit-'+key+'="'+q.id+'"]');return el?el.value.trim():(q.parsed[key]||"");};
  const categoryEl=row?.querySelector('[data-edit-category="'+q.id+'"]');const p={...q.parsed,name:cleanTechniqueTitle(read("name")),category:categoryEl?(categoryEl.value||"À déterminer"):(q.parsed.category||"À déterminer"),chinese:read("chinese"),pinyin:read("pinyin"),difficulty:"À déterminer",description:read("description"),steps:read("steps"),objectives:read("objectives"),technicalCues:read("technicalCues"),commonMistakes:read("commonMistakes"),equipment:read("equipment")};q.sourceUrl=row?.querySelector('[data-source-url="'+q.id+'"]')?.value.trim()||"";
  $("#batchProgress").textContent="Enregistrement "+(i+1)+"/"+chosen.length+" · "+(q.video?.name||"vidéo sans nom");
  try{q.video=queueItem.video?await loadChunkedFile(queueItem.video):null;const pdfMetas=Array.isArray(queueItem.pdfs)&&queueItem.pdfs.length?queueItem.pdfs:(queueItem.pdf?[queueItem.pdf]:[]);q.pdfs=[];for(const meta of pdfMetas)q.pdfs.push(await loadChunkedFile(meta));q.pdf=q.pdfs[0]||null;for(const pdfFile of q.pdfs){const pdfValidation=await validatePdfFile(pdfFile);if(!pdfValidation.ok)throw new Error("PDF invalide (« "+pdfFile.name+" ») : "+pdfValidation.reason);}q.descriptor=queueItem.descriptor?await loadChunkedFile(queueItem.descriptor):null;if(!q.video)throw new Error("Vidéo temporaire absente ou incomplète.");if(!p.name&&!q.parsed.hasMartial&&!q.pdf&&!q.descriptor)throw Error("Aucun contenu exploitable : ajoute une description, un PDF ou un descriptif avant l’enregistrement.");if(q.pdfAmbiguous||q.textAmbiguous)throw Error("Association ambiguë : vérifie les fichiers.");if(q.pdfNeedsConfirmation&&!row?.querySelector('[data-confirm-pdf="'+q.id+'"]')?.checked)throw Error("Confirme d’abord manuellement l’association entre cette vidéo et son PDF.");const fingerprint=[q.video.name,q.video.size,q.video.lastModified].join("|");const videoMatch=await findExistingVideoByIdentity(existing,q.video);const pdfMatches=[];for(const pdfFile of q.pdfs||[])pdfMatches.push({file:pdfFile,match:await findExistingPdfByContent(existing,pdfFile)});const pdfMatch=pdfMatches.find(x=>x.match)?.match||null;if(videoMatch){const pdfAlreadyOnTarget=pdfMatches.some(entry=>entry.match&&String(entry.match.id)===String(videoMatch.id));const decision=confirm("Cette vidéo semble déjà présente dans « "+videoMatch.name+" ».\n\nOK : compléter cette fiche avec les nouveaux médias sans remplacer son contenu.\nAnnuler : créer une fiche séparée.");if(decision){const sharedPdfFiles=new Set();for(const entry of pdfMatches){if(entry.match&&String(entry.match.id)!==String(videoMatch.id)&&confirm("Le PDF « "+entry.file.name+" » est déjà présent dans « "+entry.match.name+" ».\n\nVeux-tu aussi le partager avec « "+videoMatch.name+" » ?"))sharedPdfFiles.add(entry.file);}const additions=[{name:q.video.name,type:q.video.type||"video/mp4",blob:q.video,role:"video-original"}];for(const entry of pdfMatches)if(!entry.match||String(entry.match.id)===String(videoMatch.id)||sharedPdfFiles.has(entry.file))additions.push({name:entry.file.name,type:"application/pdf",blob:entry.file,role:"pdf-original"});if(q.descriptor)additions.push({name:q.descriptor.name,type:q.descriptor.type||"text/plain",blob:q.descriptor,role:"source-descriptor"});const linked=await appendNewMediaByContent(videoMatch,additions);if(linked)videoMatch.updatedAt=Date.now();q.lastError="";await commitImportedQueueItem(q,linked?videoMatch:null,{status:"duplicate",label:linked?"Fiche existante complétée":"Doublon déjà présent"});duplicates++;await recordImportResult(q,"duplicate",linked?"Fiche existante complétée":"Doublon déjà présent",videoMatch);const st=row?.querySelector('[data-batch-status="'+q.id+'"]');if(st)st.textContent=linked+" média(s) ajouté(s) à « "+videoMatch.name+" ». "+(sharedPdfFiles.size?"PDF partagé(s) ajouté(s) après confirmation.":pdfAlreadyOnTarget?"PDF déjà présent dans cette fiche.":pdfMatch?"PDF identique déjà conservé dans « "+pdfMatch.name+" » ; aucun partage demandé.":"Contenu existant préservé.");const ck=row?.querySelector('[data-batch="'+q.id+'"]');if(ck){ck.checked=false;ck.disabled=true;}continue;}}
   const sharedPdfFiles=new Set();const media=[{name:q.video.name,type:q.video.type||"video/mp4",blob:q.video,role:"video-original"}];for(const entry of pdfMatches)if(!entry.match)media.push({name:entry.file.name,type:"application/pdf",blob:entry.file,role:"pdf-original"});if(q.descriptor)media.push({name:q.descriptor.name,type:q.descriptor.type||"text/plain",blob:q.descriptor,role:"source-descriptor"});
   const item={id:crypto.randomUUID(),name:p.name||"À compléter",chinese:p.chinese,pinyin:p.pinyin,category:p.category||"À déterminer",categories:p.category&&CATEGORIES.some(c=>c[0]===p.category)?[p.category]:[],difficulty:"À déterminer",description:p.description,steps:p.steps,objectives:p.objectives,technicalCues:p.technicalCues,commonMistakes:p.commonMistakes,equipment:p.equipment,tags:[p.category,"Import vidéo + PDF"].filter(Boolean),media,sourceType:"Vidéo associée à fiche PDF préexistante",sourceDescriptorName:q.pdf?.name||q.descriptor?.name||"",sourceDescriptorText:q.pdfText||q.descriptorText||p.text||"",pdfExtractedText:q.pdfText||"",geminiPdfAnalysis:q.aiResult||null,sourceUrl:q.sourceUrl,createdAt:Date.now(),updatedAt:Date.now(),favorite:false,syncStatus:"local-only",validationStatus:q.parsed.hasMartial?"préremplie depuis PDF — à vérifier":"à compléter",videoAnalysisStatus:"analyse réalisée en amont — vidéo conservée sans nouvelle analyse",importFingerprint:fingerprint};
   const similar=findSimilarTechnique(existing,item,q.video);
   if(similar&&confirm("La vidéo « "+q.video.name+" » ressemble à la fiche « "+similar.item.name+" » ("+similar.reason+").\n\nOK : associer la vidéo et le PDF à cette fiche sans remplacer son contenu.\nAnnuler : créer une nouvelle fiche distincte.")){
    for(const entry of pdfMatches){if(entry.match&&String(entry.match.id)!==String(similar.item.id)&&confirm("Le PDF « "+entry.file.name+" » est déjà présent dans « "+entry.match.name+" ».\n\nVeux-tu aussi le partager avec « "+similar.item.name+" » ?")){sharedPdfFiles.add(entry.file);media.push({name:entry.file.name,type:"application/pdf",blob:entry.file,role:"pdf-original"});}}
    const linked=await appendNewMediaByContent(similar.item,media);similar.item.updatedAt=Date.now();q.lastError="";await commitImportedQueueItem(q,similar.item,{status:"duplicate",label:"Médias associés à une fiche existante"});duplicates++;await recordImportResult(q,"duplicate","Médias associés à une fiche existante",similar.item);const st=row?.querySelector('[data-batch-status="'+q.id+'"]');if(st)st.textContent=linked+" média(s) associé(s) à « "+similar.item.name+" ». Contenu original conservé.";const ck=row?.querySelector('[data-batch="'+q.id+'"]');if(ck){ck.checked=false;ck.disabled=true;}continue;
   }
   for(const entry of pdfMatches){if(entry.match&&confirm("Le PDF « "+entry.file.name+" » est déjà présent dans « "+entry.match.name+" ».\n\nVeux-tu aussi le partager avec la nouvelle fiche « "+p.name+" » ?")){sharedPdfFiles.add(entry.file);media.push({name:entry.file.name,type:"application/pdf",blob:entry.file,role:"pdf-original"});}}
   q.lastError="";await commitImportedQueueItem(q,item,{status:"saved",label:"Nouvelle fiche enregistrée"});existing.push(item);added++;await recordImportResult(q,"saved","Nouvelle fiche enregistrée",item);const importedCheckbox=row?.querySelector('[data-batch="'+q.id+'"]');if(importedCheckbox){importedCheckbox.checked=false;importedCheckbox.disabled=true;}let aiMessage="Fiche + médias enregistrés. Analyse Gemini effectuée avant validation uniquement ; aucune vidéo n’a été analysée.";const st=row?.querySelector('[data-batch-status="'+q.id+'"]');if(st)st.textContent=aiMessage+(sharedPdfFiles.size?" PDF partagé(s) ajouté(s) après confirmation.":pdfMatch?" PDF identique déjà présent dans « "+pdfMatch.name+" » : aucun partage demandé.":"")+" Vidéo jamais envoyée à Gemini.";const ck=row?.querySelector('[data-batch="'+q.id+'"]');if(ck){ck.checked=false;ck.disabled=true;}
  }catch(e){console.error(e);const st=row?.querySelector('[data-batch-status="'+q.id+'"]'),errorMessage=describeImportStorageError(e);if(q.imported){if(st)st.textContent="Fiche enregistrée ; automatisation IA à reprendre dans Contrôle : "+errorMessage+".";}else{const needsReview=/association ambiguë|confirme d’abord|aucun contenu exploitable|vérifie les fichiers/i.test(errorMessage);if(!needsReview)errors++;queueItem.lastError=errorMessage;queueItem.lastAttemptAt=Date.now();try{await saveJob(queueItem);}catch(saveError){console.warn("Impossible de mémoriser le détail de l’échec ; le fichier reste dans la file.",saveError);}if(st)st.textContent=(needsReview?"À vérifier : ":"Échec de l’enregistrement : ")+errorMessage+" La fiche reste dans la file et tu peux réessayer.";await recordImportResult(queueItem,needsReview?"review":"error",errorMessage);const quotaFailure=e?.name==="QuotaExceededError"||/quota|disk.?full|storage.?full|espace.*insuffisant/i.test(String(e?.message||""));if(quotaFailure){storageBlocked=true;const pauseMessage="Import suspendu automatiquement : espace de stockage insuffisant. Les éléments non traités restent dans la file. Libère de l’espace puis relance le lot.";if(st)st.textContent=pauseMessage;toast("Import suspendu pour protéger les fichiers restants.");}}}
 }
 const remaining=batchQueue.filter(q=>!q.imported&&q.kind!=="orphan-pdf").length,orphanPdfRemaining=batchQueue.filter(q=>!q.imported&&q.kind==="orphan-pdf").length;
 report.input=report.input||chosen[0].batchInputCounts||{extracted:batchQueue.length+report.results.length};report.finishedAt=remaining?null:Date.now();persistBatchImportReport(report);renderBatchImportReport(report,remaining);
 const reportCreated=report.results.filter(x=>x.status==="saved").length,reportDuplicates=report.results.filter(x=>x.status==="duplicate").length,reportErrors=report.results.filter(x=>x.status==="error").length,reportReview=report.results.filter(x=>x.status==="review").length;
 $("#batchProgress").textContent=(storageBlocked?"Import suspendu automatiquement après détection d’un manque d’espace. ":"")+"Bilan enregistré : "+reportCreated+" nouvelle(s) fiche(s) · "+reportDuplicates+" doublon(s) ou fiche(s) complétée(s) · "+reportReview+" élément(s) à vérifier · "+reportErrors+" erreur(s) réelle(s) · "+remaining+" vidéo(s) encore en attente · "+orphanPdfRemaining+" PDF isolé(s) à rattacher. Les éléments non terminés restent dans la file.";
 toast(reportCreated+" nouvelle(s) fiche(s) · "+reportDuplicates+" fiche(s) complétée(s) · "+reportErrors+" erreur(s)");
 btn.disabled=!batchQueue.some(q=>!q.imported&&q.kind!=="orphan-pdf");$("#clearBatchBtn").hidden=!batchQueue.length;await renderBatchPreview();await renderHome();
}

function analyzePastedText(){
 const raw=$("#pasteSourceText").value.trim();if(!raw){toast("Colle d'abord un texte à analyser");return;}
 const p=parseBatchText(raw,"");
 const set=(selector,value)=>{const el=$(selector);if(el&&value)el.value=value;};
 const mapped=["name","chinese","pinyin","category","difficulty","description","steps","objectives","technicalCues","commonMistakes","equipment"];
 for(const key of mapped){if(p[key])set('[name="'+key+'"]',p[key]);}
 const found=mapped.filter(k=>!!p[k]);
 $("#analysisFeedback").textContent=found.length
  ?"Champs explicitement repérés : "+found.map(k=>({name:"nom",chinese:"nom chinois",pinyin:"pinyin",category:"catégorie",difficulty:"difficulté",description:"description",steps:"étapes",objectives:"objectifs / applications",technicalCues:"points techniques",commonMistakes:"erreurs / corrections",equipment:"matériel"}[k])).join(", ")+". Les informations non repérées restent inchangées."
  :"Aucun champ clairement identifiable. Le texte n'a pas été réparti automatiquement ; complète les champs manuellement.";
 toast(found.length+" champ(s) repéré(s) — vérifie avant validation");
}
async function renderStorage(){const [items,docs,jobs]=await Promise.all([allTech(),allDocs(),allJobs()]);let bytes=0,mediaCount=0,missingMedia=0,missingDocs=0;items.forEach(t=>(t.media||[]).forEach(m=>{mediaCount++;if(m.blob instanceof Blob)bytes+=m.blob.size;else missingMedia++;}));docs.forEach(d=>{if(d.file?.blob instanceof Blob)bytes+=d.file.blob.size;else if(d.file)missingDocs++;});$("#storageCount").textContent=items.length+" fiche(s) · "+docs.filter(d=>d.file?.blob instanceof Blob).length+" PDF importé(s) · "+formatBytes(bytes)+" de médias et documents";$("#storageText").textContent="Stockage local à cet appareil. "+mediaCount+" média(s) associé(s) · "+jobs.length+" élément(s) dans la file d'import. Aucune synchronisation automatique entre instructeurs.";const health=$("#storageHealth");if(!health)return;const lines=[];try{if(navigator.storage?.estimate){const estimate=await navigator.storage.estimate(),usage=estimate.usage||0,quota=estimate.quota||0;lines.push("Espace navigateur estimé : "+formatBytes(usage)+" utilisé(s) sur "+(quota?formatBytes(quota):"quota non communiqué")+(quota?" ("+Math.max(0,100-usage/quota*100).toFixed(1)+" % disponible)":""));}else lines.push("Le navigateur ne fournit pas d'estimation de quota.");if(navigator.storage?.persisted){const persisted=await navigator.storage.persisted();lines.push(persisted?"Conservation persistante accordée par le navigateur.":"Conservation persistante non confirmée : le navigateur peut évincer des données en cas de pression de stockage.");}}catch(error){lines.push("Informations de quota indisponibles : "+(error.message||"erreur navigateur"));}const warnings=[];if(missingMedia)warnings.push(missingMedia+" média(s) sans fichier lisible");if(missingDocs)warnings.push(missingDocs+" document(s) avec fichier manquant");if(warnings.length)lines.push("À vérifier : "+warnings.join(" · "));else lines.push("Contrôle des références médias : aucun fichier manquant détecté dans les fiches et documents.");health.innerHTML=lines.map((line,i)=>'<p class="'+(i===lines.length-1&&warnings.length?"storage-warning":"")+'">'+escapeHTML(line)+'</p>').join("");}
function formatBytes(n){if(n<1024)return n+" o";if(n<1048576)return (n/1024).toFixed(1)+" Ko";return (n/1048576).toFixed(1)+" Mo";}
async function exportBackup(){const button=$("#exportBtn"),status=$("#backupStatus");if(button?.disabled)return;const original=button?.textContent;if(button){button.disabled=true;button.textContent="Préparation…";}if(status)status.textContent="Lecture des fiches et des médias…";try{const items=await allTech(),documents=await allDocs();let estimated=0,mediaCount=0;for(const t of items)for(const m of t.media||[]){if(!(m.blob instanceof Blob))throw new Error("Média illisible dans la fiche "+(t.name||t.id));estimated+=m.blob.size;mediaCount++;}for(const d of documents)if(d.file?.blob){if(!(d.file.blob instanceof Blob))throw new Error("Document illisible : "+(d.title||d.id));estimated+=d.file.blob.size;}const approximate=estimated*1.38+items.length*1800+documents.length*900;if(approximate>200*1024*1024&&!confirm("Cette sauvegarde pourrait dépasser "+formatBytes(approximate)+". La préparation demande temporairement davantage de mémoire que la taille finale. Continuer ?")){if(status)status.textContent="Export annulé. Aucune donnée n'a été modifiée.";return;}const payload=[];for(let i=0;i<items.length;i++){const t=items[i],copy={...t,media:[]};for(const m of t.media||[])copy.media.push({name:m.name,type:m.type,role:m.role,data:await blobToDataURL(m.blob)});payload.push(copy);if(status)status.textContent="Préparation des fiches et médias : "+(i+1)+"/"+items.length+" · "+mediaCount+" média(s)";}const docs=[];for(let i=0;i<documents.length;i++){const d=documents[i],copy={...d};if(d.file?.blob)copy.file={name:d.file.name,type:d.file.type,data:await blobToDataURL(d.file.blob)};docs.push(copy);if(status)status.textContent="Préparation des documents : "+(i+1)+"/"+documents.length;}const blob=new Blob([JSON.stringify({app:"Wukong Bibliothèque",version:2,exportedAt:new Date().toISOString(),counts:{techniques:payload.length,documents:docs.length,media:mediaCount},techniques:payload,documents:docs})],{type:"application/json"});downloadBlob(blob,"wukong-sauvegarde.json");if(status)status.textContent="Sauvegarde créée : "+payload.length+" fiche(s), "+docs.length+" document(s), "+mediaCount+" média(s) · "+formatBytes(blob.size)+".";toast("Sauvegarde complète préparée.");}catch(error){console.error("Export Wukong impossible",error);if(status)status.textContent="Échec de la sauvegarde : "+(error.message||"erreur inconnue")+". Aucune donnée locale n'a été supprimée.";toast("Sauvegarde impossible : "+(error.message||"erreur de lecture"));}finally{if(button){button.disabled=false;button.textContent=original||"Exporter une sauvegarde JSON";}}}
function blobToDataURL(blob){return new Promise((resolve,reject)=>{if(!(blob instanceof Blob)){reject(new Error("Le fichier à sauvegarder n'est pas lisible."));return;}const reader=new FileReader();reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject(new Error("Lecture du fichier impossible."));reader.onerror=()=>reject(reader.error||new Error("Lecture du fichier impossible."));reader.onabort=()=>reject(new Error("Lecture du fichier interrompue."));reader.readAsDataURL(blob);});}
function dataURLtoBlob(url){if(typeof url!=="string"||!/^data:[^,]*;base64,/i.test(url))throw new Error("Un média de la sauvegarde n'est pas au format attendu.");const [meta,data]=url.split(",",2),mime=meta.match(/^data:([^;]+)/i)?.[1];if(!mime||!data)throw new Error("Données de média invalides.");let bin;try{bin=atob(data);}catch{throw new Error("Encodage de média invalide.");}const arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);return new Blob([arr],{type:mime});}
async function validateRestoredPdfBlob(blob,label){if(!(blob instanceof Blob)||!blob.size)throw new Error("PDF vide ou illisible dans la sauvegarde : "+label);const bytes=new Uint8Array(await blob.slice(0,1024).arrayBuffer()),header=String.fromCharCode(...bytes);if(!header.includes("%PDF-"))throw new Error("Signature PDF absente dans la sauvegarde : "+label);}
function downloadBlob(blob,name){const a=document.createElement("a");const u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1500);}
async function importBackup(file){
 const status=$("#backupStatus");if(!file)throw Error("Fichier de sauvegarde absent.");if(file.size>200*1024*1024&&!confirm("Cette sauvegarde pèse "+formatBytes(file.size)+". Son ouverture peut demander beaucoup de mémoire. Continuer ?")){if(status)status.textContent="Restauration annulée avant lecture. Aucune donnée modifiée.";return;}if(status)status.textContent="Lecture et vérification de la sauvegarde…";
 const raw=await file.text();let obj;try{obj=JSON.parse(raw);}catch(error){throw Error("JSON invalide : "+error.message);}if(!obj||typeof obj!=="object"||!Array.isArray(obj.techniques))throw Error("Fichier de sauvegarde invalide : liste des fiches absente.");if(obj.documents!==undefined&&!Array.isArray(obj.documents))throw Error("Fichier de sauvegarde invalide : liste des documents incorrecte.");
 const current=await allTech(),currentDocs=await allDocs(),ids=new Set(current.map(t=>String(t.id))),docIds=new Set(currentDocs.map(d=>String(d.id))),normalize=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();let skipped=0;const plannedTech=[],plannedDocs=[];
 for(let index=0;index<obj.techniques.length;index++){const source=obj.techniques[index];if(status&&index%20===0)status.textContent='Vérification des fiches : '+index+'/'+obj.techniques.length+'…';
  if(!source||typeof source!=="object"||!source.id)throw Error("Une fiche de la sauvegarde n'a pas d'identifiant valide.");if(source.media!==undefined&&!Array.isArray(source.media))throw Error("Liste de médias invalide dans la fiche "+(source.name||source.id));
  const categories=[...new Set([...(Array.isArray(source.categories)?source.categories:[]),source.category].filter(x=>CATEGORIES.some(c=>c[0]===x)))],primary=categories.includes(source.category)?source.category:(categories[0]||"À déterminer");
  const media=(source.media||[]).map(m=>{if(!m||typeof m!=="object")throw Error("Entrée média invalide dans "+(source.name||source.id));const blob=m.blob instanceof Blob?m.blob:dataURLtoBlob(m.data);const copy={...m,blob};delete copy.data;return copy;});for(const item of media)if((item.type||"").includes("pdf")||/\.pdf$/i.test(item.name||""))await validateRestoredPdfBlob(item.blob,item.name||source.name||source.id);
  const t={...source,category:primary,categories,media};delete t.data;
  const duplicateById=ids.has(String(t.id)),name=normalize(t.name),duplicateByName=!!name&&[...current,...plannedTech].some(x=>normalize(x.name)===name&&techniqueCategories(x).some(category=>categories.includes(category)));
  if(duplicateById||duplicateByName){skipped++;continue;}ids.add(String(t.id));plannedTech.push(t);
 }
 for(let index=0;index<(obj.documents||[]).length;index++){const source=obj.documents[index];if(status&&index%20===0)status.textContent='Vérification des documents : '+index+'/'+obj.documents.length+'…';
  if(!source||typeof source!=="object"||!source.id)throw Error("Un document de la sauvegarde n'a pas d'identifiant valide.");
  const d={...source};if(source.file!==undefined){if(!source.file||typeof source.file!=="object")throw Error("Fichier joint invalide dans "+(source.title||source.id));if(source.file.data||source.file.blob instanceof Blob){const blob=source.file.blob instanceof Blob?source.file.blob:dataURLtoBlob(source.file.data);await validateRestoredPdfBlob(blob,source.file.name||source.title||source.id);d.file={...source.file,blob};delete d.file.data;}}
  if(docIds.has(String(d.id))){skipped++;continue;}docIds.add(String(d.id));plannedDocs.push(d);
 }
 if(!plannedTech.length&&!plannedDocs.length){if(status)status.textContent="Sauvegarde vérifiée : aucun nouvel élément à importer. "+skipped+" doublon(s) ignoré(s).";toast("Sauvegarde vérifiée : aucun nouvel élément à importer.");return;}
 const message="Importer "+plannedTech.length+" fiche(s), "+plannedDocs.length+" document(s) et "+plannedTech.reduce((n,t)=>n+t.media.length,0)+" média(s) ?\n\nLes doublons détectés seront ignorés. Les éléments existants ne seront pas remplacés.";
 if(status)status.textContent="Vérification terminée. Confirmation requise…";if(!confirm(message)){if(status)status.textContent="Restauration annulée. Aucune donnée modifiée.";toast("Restauration annulée. Aucune donnée modifiée.");return;}if(status)status.textContent="Enregistrement atomique des données…";
 await new Promise((resolve,reject)=>{let settled=false;const transaction=db.transaction([STORE,DOC_STORE],"readwrite"),fail=error=>{if(settled)return;settled=true;reject(error||new Error("Restauration annulée."));};for(const t of plannedTech)transaction.objectStore(STORE).put(t);for(const d of plannedDocs)transaction.objectStore(DOC_STORE).put(d);transaction.oncomplete=()=>{if(settled)return;settled=true;resolve();};transaction.onerror=()=>fail(transaction.error);transaction.onabort=()=>fail(transaction.error||new Error("La restauration a été annulée ; aucune écriture partielle conservée."));});
 if(status)status.textContent="Restauration terminée : "+plannedTech.length+" fiche(s), "+plannedDocs.length+" document(s), "+skipped+" doublon(s) ignoré(s).";toast("Restauration terminée : "+plannedTech.length+" fiche(s), "+plannedDocs.length+" document(s), "+skipped+" doublon(s) ignoré(s).");await renderHome();if(currentView==="library")await renderLibrary();if(currentView==="documents")await renderDocuments();
}
function getGeminiModel(){const m=localStorage.getItem("wukong-gemini-model")||"gemini-3.5-flash-lite";return ["gemini-3.5-flash-lite","gemini-3.8-flash"].includes(m)?m:"gemini-3.5-flash-lite";}
function updateControlModelLabel(){const m=getGeminiModel(),el=$("#controlModelLabel");if(el)el.textContent=m==="gemini-3.8-flash"?"Gemini 3.8 Flash · Approfondi":"Gemini 3.5 Flash-Lite · Rapide";}
function openSettings(){const saved=localStorage.getItem("wukong-gemini-api-key")||"";$("#settingsGeminiKey").value=saved;$("#geminiModelSelect").value=getGeminiModel();$("#settingsGeminiKey").type="password";$("#toggleApiKey").textContent="Afficher";$("#apiKeyStatus").textContent=saved?"Une clé API est enregistrée sur cet appareil.":"Aucune clé enregistrée.";$("#settingsOverlay").classList.add("open");$("#settingsOverlay").setAttribute("aria-hidden","false");}
function closeSettings(){$("#settingsOverlay").classList.remove("open");$("#settingsOverlay").setAttribute("aria-hidden","true");}
async function testApiKey(){const key=$("#settingsGeminiKey").value.trim();if(!key){$("#apiKeyStatus").textContent="Renseigne une clé API avant le test.";return;}const btn=$("#testApiKey"),model=$("#geminiModelSelect").value;btn.disabled=true;$("#apiKeyStatus").textContent="Vérification de la clé et du modèle "+model+"…";try{const r=await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/models/"+model+"?key="+encodeURIComponent(key));const data=await r.json();if(!r.ok)throw Error(data.error?.message||"Modèle inaccessible (HTTP "+r.status+")");if(!(data.supportedGenerationMethods||[]).includes("generateContent"))throw Error("Ce modèle ne propose pas generateContent pour cette clé.");$("#apiKeyStatus").textContent="Connexion réussie : "+model+" est accessible avec cette clé.";$("#apiKeyStatus").classList.add("success");}catch(e){$("#apiKeyStatus").textContent="Échec du test : "+e.message;$("#apiKeyStatus").classList.remove("success");}finally{btn.disabled=false;}}
function saveApiKey(){const key=$("#settingsGeminiKey").value.trim();if(!key){$("#apiKeyStatus").textContent="Renseigne une clé API avant de l'enregistrer.";return;}localStorage.setItem("wukong-gemini-api-key",key);localStorage.setItem("wukong-gemini-model",$("#geminiModelSelect").value);$("#apiKeyStatus").textContent="Clé API et modèle enregistrés sur cet appareil.";$("#apiKeyStatus").classList.add("success");updateControlModelLabel();toast("Configuration IA enregistrée");}
function deleteApiKey(){localStorage.removeItem("wukong-gemini-api-key");$("#settingsGeminiKey").value="";$("#apiKeyStatus").textContent="Clé API supprimée de cet appareil.";$("#apiKeyStatus").classList.remove("success");toast("Clé API supprimée");}
function bind(){document.addEventListener("input",e=>{const objective=e.target.closest("[data-path-objective]");if(objective)pathDraftObjectives[objective.dataset.pathObjective]=objective.value;});document.addEventListener("change",e=>{const level=e.target.closest("#pathLevelSelect");if(level)pathDraftLevel=level.value;});document.addEventListener("click",e=>{const pa=e.target.closest("[data-path-add]");if(pa){const id=$("#pathTechniqueSelect").value;if(id&&!pathDraft.includes(id))pathDraft.push(id);renderPathEditor();return;}const ps=e.target.closest("[data-path-save]");if(ps){saveLearningPath();return;}const pc=e.target.closest("[data-path-cancel]");if(pc){pathDraft=[];pathDraftObjectives={};pathEditingId="";pathDraftLevel="debutant";renderPathEditor().then(()=>{if($("#pathNameInput"))$("#pathNameInput").value="";});return;}const pe=e.target.closest("[data-path-edit]");if(pe){editLearningPath(pe.dataset.pathEdit);return;}const pd=e.target.closest("[data-path-delete]");if(pd){deleteLearningPath(pd.dataset.pathDelete);return;}const pdup=e.target.closest("[data-path-duplicate]");if(pdup){duplicateLearningPath(pdup.dataset.pathDuplicate);return;}const pr=e.target.closest("[data-path-remove]");if(pr){pathDraft=pathDraft.filter(id=>id!==pr.dataset.pathRemove);renderPathEditor();return;}const pu=e.target.closest("[data-path-up]");if(pu){const i=Number(pu.dataset.pathUp);if(i>0)[pathDraft[i-1],pathDraft[i]]=[pathDraft[i],pathDraft[i-1]];renderPathEditor();return;}const pdown=e.target.closest("[data-path-down]");if(pdown){const i=Number(pdown.dataset.pathDown);if(i<pathDraft.length-1)[pathDraft[i+1],pathDraft[i]]=[pathDraft[i],pathDraft[i+1]];renderPathEditor();return;}const learningAdd=e.target.closest("[data-learning-add]");if(learningAdd){e.preventDefault();e.stopPropagation();addLearningLink(learningAdd.dataset.learningAdd);return;}const learningRemove=e.target.closest("[data-learning-remove]");if(learningRemove){e.preventDefault();e.stopPropagation();removeLearningLink(learningRemove.dataset.learningRemove,learningRemove.dataset.learningTargetId);return;}const quickSearch=e.target.closest("[data-search-chip]");if(quickSearch){e.preventDefault();$("#searchInput").value=quickSearch.dataset.searchChip;$("#categoryFilter").value="";renderLibrary();return;}const quickCategory=e.target.closest("[data-search-category]");if(quickCategory){e.preventDefault();$("#searchInput").value="";$("#categoryFilter").value=quickCategory.dataset.searchCategory;renderLibrary();return;}const orphanAttach=e.target.closest("[data-orphan-attach]");if(orphanAttach){e.preventDefault();e.stopPropagation();attachOrphanPdfToTechnique(orphanAttach.dataset.orphanAttach);return;}const orphanAnalyze=e.target.closest("[data-orphan-analyze]");if(orphanAnalyze){e.preventDefault();e.stopPropagation();analyzeOrphanPdfWithGemini(orphanAnalyze.dataset.orphanAnalyze);return;}const orphanCreate=e.target.closest("[data-orphan-create]");if(orphanCreate){e.preventDefault();e.stopPropagation();createTechniqueFromOrphanPdf(orphanCreate.dataset.orphanCreate);return;}const orphanExport=e.target.closest("[data-orphan-export]");if(orphanExport){e.preventDefault();e.stopPropagation();orphanExport.disabled=true;exportOrphanedChunkGroup(orphanExport.dataset.orphanExport,orphanExport.dataset.orphanRole).catch(error=>{console.error("Récupération du groupe orphelin impossible",error);toast("Export impossible : "+(error.message||String(error)));}).finally(()=>{orphanExport.disabled=false;});return;}const diagnosticVerify=e.target.closest("[data-diagnostic-verify]");if(diagnosticVerify){e.preventDefault();e.stopPropagation();verifyImportDiagnosticJob(diagnosticVerify.dataset.diagnosticVerify);return;}const diagnosticGemini=e.target.closest("[data-diagnostic-gemini]");if(diagnosticGemini){e.preventDefault();e.stopPropagation();retryImportDiagnosticGemini(diagnosticGemini.dataset.diagnosticGemini);return;}const batchRemove=e.target.closest("[data-batch-remove]");if(batchRemove){e.preventDefault();e.stopPropagation();removeBatchQueueItem(batchRemove.dataset.batchRemove);return;}const bulkSelect=e.target.closest("[data-bulk-select]");if(bulkSelect){e.stopPropagation();return;}const associationReview=e.target.closest("[data-association-review]");if(associationReview){e.preventDefault();e.stopPropagation();openAssociationReview(associationReview.dataset.associationReview,associationReview.dataset.associationKind);return;}const associationApply=e.target.closest("[data-association-apply]");if(associationApply){e.preventDefault();e.stopPropagation();applyAssociationMedia(associationApply.dataset.associationApply);return;}if(e.target.closest("[data-association-close]")){runLibraryQualityScan();return;}const qualityApply=e.target.closest("[data-quality-apply]");if(qualityApply){e.preventDefault();e.stopPropagation();applyQualitySuggestion(qualityApply.dataset.qualityApply);return;}const qualityEnhance=e.target.closest("[data-quality-enhance]");if(qualityEnhance){prepareQualityEnhancements(qualityEnhance.dataset.qualityEnhance?[qualityEnhance.dataset.qualityEnhance]:null);return;}const qualityJump=e.target.closest("[data-quality-jump]");if(qualityJump){e.preventDefault();const section=$("#"+qualityJump.dataset.qualityJump);section?.scrollIntoView({behavior:"smooth",block:"start"});return;}const qualityScan=e.target.closest("[data-quality-scan]");if(qualityScan){runLibraryQualityScan();return;}const selectionToggle=e.target.closest("[data-selection-mode-toggle]");if(selectionToggle){e.preventDefault();librarySelectionMode=!librarySelectionMode;if(!librarySelectionMode)librarySelectedIds.clear();renderLibrary();return;}const bulkAction=e.target.closest("[data-bulk-select-visible],[data-bulk-clear],[data-bulk-add-categories],[data-bulk-remove-categories],[data-bulk-apply-difficulty],[data-bulk-archive],[data-bulk-restore]");if(bulkAction){e.preventDefault();if(bulkAction.hasAttribute("data-bulk-select-visible")){libraryVisibleIds.forEach(id=>librarySelectedIds.add(id));renderLibrary();}else if(bulkAction.hasAttribute("data-bulk-clear")){librarySelectedIds.clear();renderLibrary();}else if(bulkAction.hasAttribute("data-bulk-add-categories"))applyBulkLibraryAction("add");else if(bulkAction.hasAttribute("data-bulk-remove-categories"))applyBulkLibraryAction("remove");else if(bulkAction.hasAttribute("data-bulk-archive"))applyBulkLibraryAction("archive");else if(bulkAction.hasAttribute("data-bulk-restore"))applyBulkLibraryAction("restore");else applyBulkLibraryAction("difficulty");return;}const mergeApply=e.target.closest("[data-merge-apply]");if(mergeApply){e.preventDefault();e.stopPropagation();applyReviewedMerge(mergeApply.dataset.mergeTarget,mergeApply.dataset.mergeSource);return;}const mergeReview=e.target.closest("[data-merge-review]");if(mergeReview){e.preventDefault();e.stopPropagation();openMergeReview(mergeReview.dataset.mergeReview,mergeReview.dataset.mergeSource);return;}if(e.target.closest("[data-merge-close]")){runLibraryQualityScan();return;}const qualityEdit=e.target.closest("[data-quality-edit]");if(qualityEdit){e.preventDefault();e.stopPropagation();editTechnique(qualityEdit.dataset.qualityEdit);return;}const titleOpen=e.target.closest("[data-title-open]");if(titleOpen){e.preventDefault();e.stopPropagation();returnToTitleReview=true;openDetail(titleOpen.dataset.titleOpen);return;}const categoryToggle=e.target.closest("[data-category-toggle]");if(categoryToggle){e.preventDefault();const options=$("#categoryRepairList").querySelector('[data-category-options="'+categoryToggle.dataset.categoryToggle+'"]');if(options){const opening=options.hidden;options.hidden=!opening;categoryToggle.setAttribute("aria-expanded",String(opening));categoryToggle.querySelector("span").textContent=opening?"Masquer les catégories":"Modifier les catégories";}return;}const categoryOpen=e.target.closest("[data-category-open]");if(categoryOpen){e.preventDefault();e.stopPropagation();returnToCategoryReview=true;openDetail(categoryOpen.dataset.categoryOpen);return;}const ignored=e.target.closest("[data-repair-ignore]");if(ignored){ignoreRepairCandidate(ignored.dataset.repairIgnore,Number(ignored.dataset.repairIndex));return;}const nav=e.target.closest("[data-view]");if(nav){e.preventDefault();go(nav.dataset.view);return;}const cat=e.target.closest("[data-category]");if(cat){activeCategory=cat.dataset.category;$("#categoryFilter").value=activeCategory;go("library");renderLibrary();return;}const fav=e.target.closest("[data-fav]");if(fav){e.stopPropagation();toggleFavorite(fav.dataset.fav);return;}const cardEl=e.target.closest("[data-open]");if(cardEl)openDetail(cardEl.dataset.open);});$("#topAdd").onclick=()=>go("add");$("#topBulk").onclick=()=>go("bulk");$("#controlShortcut").onclick=()=>go("control");$("#settingsBtn").onclick=openSettings;$("#closeSettings").onclick=closeSettings;$("#settingsOverlay").addEventListener("click",e=>{if(e.target.id==="settingsOverlay")closeSettings();});$("#toggleApiKey").onclick=()=>{const f=$("#settingsGeminiKey");f.type=f.type==="password"?"text":"password";$("#toggleApiKey").textContent=f.type==="password"?"Afficher":"Masquer";};$("#testApiKey").onclick=testApiKey;$("#saveApiKey").onclick=saveApiKey;$("#deleteApiKey").onclick=deleteApiKey;$("#exploreBtn").onclick=()=>go("library");$("#techForm").addEventListener("submit",handleSubmit);$("#analyzeTextBtn").onclick=analyzePastedText;$("#prepareBatchBtn").onclick=prepareBatch;$("#previewPdfPathReconciliationBtn").onclick=()=>{const preview=buildExactPdfPathReconciliationPreview(batchQueue);$("#batchProgress").textContent="Précontrôle en lecture seule : "+preview.videoTasks+" tâche(s) vidéo · "+preview.candidates+" PDF candidat(s) · "+preview.proposals.length+" correspondance(s) exacte(s) et unique(s) proposée(s) · "+preview.ambiguous.length+" ambiguïté(s) · "+preview.withoutPath+" chemin(s) vidéo manquant(s) · "+preview.unmatched+" sans candidat correspondant. Aucune donnée n’a été modifiée. Les propositions ne sont pas encore appliquées.";};$("#analyzePDFButton").onclick=analyzeBatchPdfWithGemini;$("#verifyBatchReanalysisBtn").onclick=verifyBatchReanalysisReady;$("#reanalyzeAllBatchPdfsBtn").onclick=reanalyzeAllBatchPdfs;$("#pauseBatchGeminiBtn").onclick=pauseBatchGeminiAnalysis;$("#resumeBatchGeminiBtn").onclick=analyzeBatchPdfWithGemini;$("#scanBatchDuplicatesBtn").onclick=scanBatchDuplicates;$("#importBatchBtn").onclick=importBatch;$("#batchPreview").addEventListener("input",e=>{if(e.target.id==="batchQueueSearch"){batchQueueSearch=e.target.value;applyBatchQueueFilters();}});$("#batchPreview").addEventListener("click",async e=>{const restore=e.target.closest("[data-batch-restore-reanalysis]");if(restore){const q=batchQueue.find(item=>String(item.id)===restore.dataset.batchRestoreReanalysis);if(!q?.parsedBeforeReanalysis){toast("Aucune sauvegarde antérieure disponible pour cette fiche.");return;}q.parsed=q.parsedBeforeReanalysis;q.aiResult=q.aiResultBeforeReanalysis||null;delete q.parsedBeforeReanalysis;delete q.aiResultBeforeReanalysis;await saveJob(q);await renderBatchPreview();toast("Ancienne fiche restaurée.");return;}const jump=e.target.closest("[data-batch-scroll]");if(jump){const rows=[...$("#batchPreview").querySelectorAll("[data-batch-row]:not([hidden])")];const target=jump.dataset.batchScroll==="bottom"?rows[rows.length-1]:rows[0];if(target)target.scrollIntoView({block:jump.dataset.batchScroll==="bottom"?"end":"start",behavior:"smooth"});else $("#batchPreview").scrollTo({top:jump.dataset.batchScroll==="bottom"?$("#batchPreview").scrollHeight:0,behavior:"smooth"});return;}const filter=e.target.closest("[data-batch-filter]");if(filter){batchQueueFilter=filter.dataset.batchFilter;applyBatchQueueFilterButtons();applyBatchQueueFilters();}});$("#batchPreview").addEventListener("change",async e=>{const el=e.target,row=el.closest("[data-batch-row]");if(!row)return;const q=batchQueue.find(x=>x.id===row.dataset.batchRow);if(!q)return;const edit=[...el.attributes].find(x=>x.name.startsWith("data-edit-"));if(edit){const key=edit.name.slice(10);q.parsed[key]=el.value;updateBatchReviewOnEdit(q);row.dataset.batchNoTitle=cleanTechniqueTitle(q.parsed.name)?"0":"1";row.dataset.batchDuplicate="0";row.dataset.batchUnreviewed="1";applyBatchQueueFilters();}if(el.hasAttribute("data-source-url"))q.sourceUrl=el.value;if(el.hasAttribute("data-duplicate-confirm"))q.duplicateAccepted=el.checked;if(el.hasAttribute("data-pdf-candidate")){const roles=[...row.querySelectorAll('[data-pdf-candidate="'+q.id+'"]:checked')].map(x=>x.value),candidates=(q.pdfCandidates||[]).filter(candidate=>roles.includes(candidate.role));try{const selected=[],texts=[];for(const candidate of candidates){const file=await loadChunkedFile(candidate.meta),validation=await validatePdfFile(file);if(!validation.ok)throw new Error(candidate.name+" : "+validation.reason);selected.push(candidate.meta);const text=await extractPdfText(file);texts.push("DOCUMENT : "+candidate.name+"\\n"+text);}q.pdfs=selected;q.pdf=selected[0]||null;q.sourceIds=[...new Set([...(q.sourceIds||[]).filter(sourceId=>!(q.pdfCandidates||[]).some(candidate=>candidate.sourceId===sourceId)),...(candidates.map(candidate=>candidate.sourceId).filter(Boolean))])];q.pdfAmbiguous=selected.length===0;q.pdfNeedsConfirmation=selected.length>0;q.pdfMatchMethod=selected.length>1?"sélection manuelle de plusieurs PDF":"choix manuel";q.pdfText=texts.join("\\n\\n");q.pdfError=selected.length&&!q.pdfText.trim()?"Aucun texte sélectionnable dans les PDF choisis.":"";const report=loadLastBatchImportReport();if(report?.batchId===q.batchId){for(const source of report.manifest||[]){const candidate=(q.pdfCandidates||[]).find(item=>item.sourceId===source.id);if(candidate){source.queueItemIds=(source.queueItemIds||[]).filter(id=>String(id)!==String(q.id));source.associations=(source.associations||[]).filter(item=>String(item.queueItemId)!==String(q.id));if(candidates.some(item=>item.sourceId===source.id)){source.queueItemIds=[...(source.queueItemIds||[]),q.id];source.associations=[...(source.associations||[]),{queueItemId:q.id,role:"pdf",confirmedManually:true}];source.status="associated";source.queueItemId=source.queueItemIds[0]||null;}else if(!(source.queueItemIds||[]).length){source.status=(source.candidateQueueItemIds||[]).length?"candidate":"unassigned";source.queueItemId=null;}}}report.updatedAt=Date.now();persistBatchImportReport(report);}if(selected.length){const parsed=parseBatchText(q.pdfText,q.video?.name||"");parsed.text="";if(q.globalCategory)parsed.category=q.globalCategory;q.parsed=parsed;}}catch(error){q.pdfs=[];q.pdf=null;q.pdfAmbiguous=true;q.pdfNeedsConfirmation=false;q.pdfError="PDF candidat illisible : "+error.message;toast(q.pdfError);}await saveJob(q);await renderBatchPreview();return;}await saveJob(q);});$("#resumeBatchBtn").onclick=restoreBatchQueue;$("#clearBatchBtn").onclick=clearBatchQueue;$("#refreshImportDiagnosticsBtn").onclick=renderImportDiagnostics;$("#exportImportDiagnosticsBtn").onclick=exportImportDiagnostics;$("#reconcileBatchBtn").onclick=reconcileLastBatchImport;document.addEventListener("click",e=>{const storageCheck=e.target.closest("[data-verify-batch-storage]");if(storageCheck){e.preventDefault();e.stopPropagation();storageCheck.disabled=true;exportBatchStorageIntegrityDiagnostic(storageCheck.dataset.verifyBatchStorage).catch(error=>{console.error("Vérification des médias impossible",error);toast("Vérification impossible : "+(error.message||String(error)));}).finally(()=>{storageCheck.disabled=false;});return;}const structureExport=e.target.closest("[data-export-batch-structure]");if(structureExport){e.preventDefault();e.stopPropagation();structureExport.disabled=true;exportBatchStructureDiagnostic(structureExport.dataset.exportBatchStructure).catch(error=>{console.error("Export diagnostic du lot impossible",error);toast("Export impossible : "+(error.message||String(error)));}).finally(()=>{structureExport.disabled=false;});return;}const pendingRecover=e.target.closest("[data-rebuild-pending-batch-report]");if(pendingRecover){e.preventDefault();e.stopPropagation();pendingRecover.disabled=true;rebuildPendingBatchReport(pendingRecover.dataset.rebuildPendingBatchReport).finally(()=>{pendingRecover.disabled=false;});}const recover=e.target.closest("[data-rebuild-import-report]");if(recover){rebuildImportedBatchReport(recover.dataset.rebuildImportReport);}const stagingRecover=e.target.closest("[data-recover-staging-batch]");if(stagingRecover){e.preventDefault();e.stopPropagation();stagingRecover.disabled=true;recoverStagingBatch(stagingRecover.dataset.recoverStagingBatch).catch(error=>{console.error("Récupération du lot ZIP impossible",error);toast("Récupération impossible : "+(error.message||String(error)));}).finally(()=>{stagingRecover.disabled=false;});}});$("#batchReconciliation").addEventListener("click",e=>{const openTask=e.target.closest("[data-open-batch-job]");if(openTask){const id=String(openTask.dataset.openBatchJob||"");batchQueueFilter="all";batchQueueSearch="";if($("#batchQueueSearch"))$("#batchQueueSearch").value="";applyBatchQueueFilterButtons();applyBatchQueueFilters();const row=$("#batchPreview").querySelector('[data-batch-row="'+CSS.escape(id)+'"]');if(row){row.scrollIntoView({behavior:"smooth",block:"center"});row.classList.add("manifest-task-focus");setTimeout(()=>row.classList.remove("manifest-task-focus"),2400);}else toast("Cette tâche n’est plus dans la file active. Consulte le bilan ou l’historique du lot.");return;}if(e.target.closest("[data-export-batch-reconciliation]"))exportBatchReconciliation();if(e.target.closest("[data-export-batch-manifest-csv]"))exportBatchSourceManifestCsv();});if($("#geminiModelSelect"))$("#geminiModelSelect").value=getGeminiModel();updateControlModelLabel();$("#batchFiles").addEventListener("change",()=>{$("#batchPreview").innerHTML="";$("#batchProgress").textContent="Fichiers sélectionnés. Clique sur « Lire les PDF et préparer le lot ».";$("#importBatchBtn").disabled=true;});$("#batchFolder").addEventListener("change",()=>{$("#batchPreview").innerHTML="";$("#batchProgress").textContent="Dossier sélectionné. Clique sur « Lire les PDF et préparer le lot ».";$("#importBatchBtn").disabled=true;});$("#batchZipFiles").addEventListener("change",()=>{$("#batchPreview").innerHTML="";$("#batchProgress").textContent="Archive(s) ZIP sélectionnée(s). Choisis une catégorie globale puis lance la préparation.";$("#importBatchBtn").disabled=true;});$("#addDocumentBtn").onclick=addNewDocument;$("#extractSearch").addEventListener("input",renderDocuments);$("#techForm").addEventListener("reset",()=>delete $("#techForm").dataset.editId);document.addEventListener("change",e=>{if(e.target.id==="showArchivedToggle"){librarySelectedIds.clear();renderLibrary();return;}const bulk=e.target.closest("[data-bulk-select]");if(bulk){const id=String(bulk.dataset.bulkSelect);if(bulk.checked)librarySelectedIds.add(id);else librarySelectedIds.delete(id);const meta=$("#resultMeta");if(meta)meta.textContent=libraryVisibleIds.length+" technique(s) · "+librarySelectedIds.size+" sélectionnée(s)";const head=$("#bulkLibraryTools .bulk-tools-head span");if(head)head.textContent=librarySelectedIds.size+" sélectionnée(s)";return;}const f=e.target.closest("[data-doc-file]");if(f)attachDocumentFile(f.dataset.docFile,f.files[0]);});document.addEventListener("click",e=>{const b=e.target.closest("[data-open-doc]");if(b)openDocument(b.dataset.openDoc);const p=e.target.closest("[data-prefill-extract]");if(p)prefillExtract(Number(p.dataset.prefillExtract));});$("#sourceDocumentSelect").addEventListener("change",async e=>{const d=(await allDocs()).find(x=>x.id===e.target.value);if(d)$("[name=sourceFederation]").value=d.federation;});$("#pathSearchInput").addEventListener("input",renderLearningPaths);$("#searchInput").addEventListener("input",renderLibrary);$("#categoryFilter").addEventListener("change",renderLibrary);$("#difficultyFilter").addEventListener("change",renderLibrary);$("#mediaFilter").addEventListener("change",renderLibrary);$("#backBtn").onclick=()=>{if(returnToCategoryReview){returnToCategoryReview=false;go("control");setTimeout(()=>$("#categoryRepairList").scrollIntoView({behavior:"smooth",block:"start"}),80);}else if(returnToTitleReview){returnToTitleReview=false;go("control");setTimeout(()=>$("#titleRepairList").scrollIntoView({behavior:"smooth",block:"start"}),80);}else go("library");};$("#storageLink").onclick=()=>go("storage");$("#refreshStorageBtn").onclick=()=>renderStorage();$("#controlSettingsBtn").onclick=openSettings;$("#scanQualityBtn").onclick=scanLibraryQuality;$("#geminiModelSelect").addEventListener("change",()=>{localStorage.setItem("wukong-gemini-model",$("#geminiModelSelect").value);updateControlModelLabel();});$("#titleRepairList").addEventListener("change",e=>persistRepairEdit("titles",e));$("#categoryRepairList").addEventListener("change",e=>persistRepairEdit("categories",e));$("#scanTitlesBtn").onclick=scanExistingTitles;$("#pauseTitlesBtn").onclick=()=>requestRepairPause("titles");$("#stopTitlesBtn").onclick=()=>requestRepairStop("titles");$("#resetTitlesBtn").onclick=()=>resetRepairJob("titles");$("#applyTitlesBtn").onclick=applyExistingTitleRepairs;$("#selectAllTitlesBtn").onclick=()=>selectAllTitleCandidates(true);$("#deselectAllTitlesBtn").onclick=()=>selectAllTitleCandidates(false);$("#scanCategoriesBtn").onclick=scanExistingCategories;$("#pauseCategoriesBtn").onclick=()=>requestRepairPause("categories");$("#stopCategoriesBtn").onclick=()=>requestRepairStop("categories");$("#resetCategoriesBtn").onclick=()=>resetRepairJob("categories");$("#applyCategoriesBtn").onclick=applyExistingCategoryRepairs;$("#selectAllCategoriesBtn").onclick=()=>selectAllCategoryCandidates(true);$("#deselectAllCategoriesBtn").onclick=()=>selectAllCategoryCandidates(false);$("#exportBtn").onclick=exportBackup;$("#backupInput").addEventListener("change",async e=>{try{if(e.target.files[0])await importBackup(e.target.files[0]);}catch(err){console.error("Restauration Wukong impossible",err);const status=$("#backupStatus");if(status)status.textContent="Échec de la restauration : "+(err.message||"erreur inconnue")+". Les données existantes ont été conservées.";toast("Restauration impossible : "+(err.message||"erreur de lecture"));}e.target.value="";});}
function connection(){const online=navigator.onLine;$("#connectionText").textContent=online?"Connecté · stockage local actif":"Hors ligne · bibliothèque locale";$(".sync-state").classList.toggle("online",online);}
function restoreRepairJobs(){for(const kind of ["titles","categories"]){const state=getRepairState(kind);if(state){state.running=false;state.pauseRequested=false;if(state.pendingIds?.length)state.paused=true;putRepairState(kind,state);renderRepairJob(kind,state);}}pruneReviewedTitleCandidates().catch(e=>console.warn("Nettoyage des titres déjà validés impossible",e));}
async function init(){db=await openDB();await migrateTitleReviewState();await seedDocs();categorySetup();bind();restoreRepairJobs();await setupDocumentOptions();await restoreBatchQueue();connection();window.addEventListener("online",connection);window.addEventListener("offline",connection);await renderHome();if("serviceWorker"in navigator && location.protocol!=="file:"){navigator.serviceWorker.addEventListener("controllerchange",()=>{if(!window.__wukongSwReload){window.__wukongSwReload=true;location.reload();}});navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).then(reg=>{reg.update().catch(()=>{});if(reg.waiting)reg.waiting.postMessage({type:"SKIP_WAITING"});reg.addEventListener("updatefound",()=>{const worker=reg.installing;if(worker)worker.addEventListener("statechange",()=>{if(worker.state==="installed"&&navigator.serviceWorker.controller)worker.postMessage({type:"SKIP_WAITING"});});});}).catch(()=>{});}if(navigator.storage?.persist){navigator.storage.persist().then(ok=>{if(ok)console.info("Stockage persistant accordé");}).catch(error=>console.warn("Demande de conservation persistante indisponible",error));}}
function showStartupError(error){const panel=$("#startupError");if(!panel){toast("Démarrage impossible : "+(error?.message||"erreur inconnue"));return;}const detail=$("#startupErrorDetail");if(detail)detail.textContent=(error?.name?error.name+" : ":"")+(error?.message||"Une erreur inconnue a interrompu le démarrage.");panel.hidden=false;panel.setAttribute("aria-hidden","false");}
init().catch(err=>{console.error("Initialisation Wukong impossible",err);showStartupError(err);});

document.addEventListener("change",async event=>{
 const input=event.target.closest("[data-diagnostic-repair]");
 if(!input||!input.files?.[0])return;
 const file=input.files[0],jobId=input.dataset.diagnosticRepair,role=input.dataset.diagnosticRepairRole,target=input.dataset.diagnosticRepairTarget||role;
 input.disabled=true;
 try{await repairImportDiagnosticSource(jobId,role,file,target);}
 finally{input.value="";input.disabled=false;}
});
document.addEventListener("click",async event=>{
 const button=event.target.closest("[data-diagnostic-rollback]");
 if(!button)return;
 button.disabled=true;
 try{await rollbackImportDiagnosticRepair(button.dataset.diagnosticRollback);}
 finally{button.disabled=false;}
});
document.addEventListener("click",async event=>{
 const button=event.target.closest("[data-diagnostic-resume]");
 if(!button)return;
 button.disabled=true;
 try{await resumeInterruptedImportJob(button.dataset.diagnosticResume);}
 finally{button.disabled=false;}
});
document.addEventListener("change",async event=>{
 const input=event.target.closest("[data-diagnostic-repair-multiple]");
 if(!input||!input.files?.length)return;
 const files=[...input.files],jobId=input.dataset.diagnosticRepairMultiple;
 input.disabled=true;
 try{await repairImportDiagnosticSources(jobId,files);}
 finally{input.value="";input.disabled=false;}
});

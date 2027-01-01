import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(resolve(root, file), "utf8");
const app = read("app.js");
const html = read("index.html");
const css = read("styles.css");
const sw = read("sw.js");
const manifest = JSON.parse(read("manifest.webmanifest"));

function check(label, fn) {
  try { fn(); console.log("✓ " + label); }
  catch (error) { console.error("✗ " + label + ": " + error.message); process.exitCode = 1; }
}
async function checkAsync(label, fn) {
  try { await fn(); console.log("✓ " + label); }
  catch (error) { console.error("✗ " + label + ": " + error.message); process.exitCode = 1; }
}

check("Syntaxe app.js", () => {
  const result = spawnSync(process.execPath, ["--check", resolve(root, "app.js")], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
check("Syntaxe sw.js", () => {
  const result = spawnSync(process.execPath, ["--check", resolve(root, "sw.js")], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
check("Identifiants HTML uniques", () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
  assert.ok(ids.length > 0, "Aucun identifiant HTML trouvé");
  assert.equal(new Set(ids).size, ids.length, "Des identifiants HTML sont dupliqués");
});
check("Sélecteurs DOM statiques présents", () => {
  const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
  const selectors = [...app.matchAll(/document\.querySelector\(["']#([A-Za-z][\w-]*)["']\)/g)].map((match) => match[1]);
  const missing = [...new Set(selectors.filter((id) => !ids.has(id)))];
  assert.deepEqual(missing, [], "Sélecteurs statiques absents du HTML : " + missing.join(", "));
});
check("Version visible et cache PWA cohérents", () => {
  const versions = [...html.matchAll(/version (10\.\d+(?:\.\d+)?)/g)].map((match) => match[1]);
  assert.ok(versions.length >= 3, "Les références de version visibles sont introuvables");
  assert.equal(new Set(versions).size, 1, "Plusieurs versions visibles différentes : " + [...new Set(versions)].join(", "));
  const cache = sw.match(/const CACHE="wukong-shell-v(10-\d+(?:-\d+)?)"/)?.[1];
  assert.ok(cache, "Version du cache introuvable");
  assert.equal(cache.replaceAll("-", "."), versions[0], "La version du cache ne correspond pas à l'interface");
});
check("Ressources du service worker présentes", () => {
  const match = sw.match(/const ASSETS=\[([^\]]+)\]/);
  assert.ok(match, "Liste ASSETS introuvable");
  const assets = [...match[1].matchAll(/["']([^"']+)["']/g)].map((item) => item[1]);
  assert.ok(assets.length >= 4, "Liste de ressources trop courte");
  for (const asset of assets) assert.ok(existsSync(resolve(root, asset.replace(/^\.\//, ""))), "Ressource absente : " + asset);
});
check("Manifest PWA cohérent", () => {
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.start_url && manifest.scope);
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  for (const icon of manifest.icons) assert.ok(existsSync(resolve(root, icon.src)), "Icône absente : " + icon.src);
});
check("Détection homogène des médias même sans type MIME", () => {
  assert.match(app, /function mediaKind\(media\)/, "Classification centrale des médias absente");
  assert.match(app, /media\.some\(m=>mediaKind\(m\)===filter\)/, "Les filtres n'utilisent pas la classification centrale");
  assert.match(app, /const videos=media\.filter\(m=>mediaKind\(m\)==="video"\)/, "La fiche détaillée ne reconnaît pas les vidéos par extension");
  assert.match(app, /const images=media\.filter\(m=>mediaKind\(m\)==="image"\)/, "Les images ne sont pas reconnues par extension");
  const start = app.indexOf("function mediaKind("), end = app.indexOf("function card(", start);
  assert.ok(start >= 0 && end > start, "Fonction de classification introuvable");
  const context = {};
  vm.runInNewContext(app.slice(start, end) + "\nglobalThis.mediaKind=mediaKind;", context);
  const kind = context.mediaKind;
  assert.equal(kind({name:"combat.MP4"}), "video");
  assert.equal(kind({name:"fiche.PDF"}), "pdf");
  assert.equal(kind({name:"photo.JPEG"}), "image");
  assert.equal(kind({type:"video/webm"}), "video");
  assert.equal(kind({type:"application/pdf"}), "pdf");
  assert.equal(kind({name:"notes.txt"}), "file");
  assert.equal(kind({}), "file");
});
check("Audit des fiches, catégories, recherche et favoris", () => {
  assert.match(app, /async function handleSubmit\(e\)/, "Enregistrement de fiche absent");
  const submitStart=app.indexOf("async function handleSubmit("), submitEnd=app.indexOf("const SEED_DOCS",submitStart), submit=app.slice(submitStart,submitEnd);
  assert.match(submit, /const media=\[\.\.\.\(existing\?\.media\|\|\[\]\)/, "La modification doit conserver les médias existants");
  assert.match(submit, /favorite:existing\?\.favorite\|\|false/, "La modification doit conserver le favori");
  assert.match(submit, /createdAt:existing\?\.createdAt\|\|Date\.now\(\)/, "La modification doit conserver la date de création");
  assert.match(submit, /await saveTech\(record\)/, "La fiche n'est pas persistée");
  assert.match(app, /async function editTechnique\(id\)/, "Édition de fiche absente");
  assert.match(app, /input\.checked=selectedCats\.includes\(input\.value\)/, "Les catégories multiples ne sont pas restaurées à l'édition");
  assert.match(app, /function techniqueCategories\(t\)/, "Normalisation des catégories absente");
  assert.match(app, /function techniqueSearchFields\(t\)/, "Index de recherche des champs absent");
  assert.match(app, /scores\.every\(n=>n>0\)/, "La recherche multi-termes ne vérifie pas chaque terme");
  assert.match(app, /SEARCH_SYNONYMS/, "Synonymes de recherche absents");
  assert.match(app, /async function toggleFavorite\(id\)/, "Action favori absente");
  assert.match(app, /filter\(t=>t\.favorite&&!t\.archivedAt\)/, "Les favoris archivés doivent rester masqués");
  assert.match(app, /async function applyBulkLibraryAction\(action\)/, "Gestion groupée des catégories absente");
});
check("Audit des parcours et relations pédagogiques", () => {
  assert.match(app, /async function addLearningLink\(sourceId\)/, "Création des relations absente");
  assert.match(app, /reachesSource\(targetId\)/, "La prévention des cycles de relations est absente");
  assert.match(app, /async function removeLearningLink\(sourceId,targetId\)/, "Suppression d'une relation absente");
  assert.match(app, /async function saveLearningPath\(\)/, "Enregistrement des parcours ordonnés absent");
  assert.match(app, /pathDraft\.length<2/, "La validation du nombre minimal d'étapes est absente");
  assert.match(app, /async function saveTechniquesAtomically\(items\)/, "Enregistrement transactionnel des parcours absent");
  assert.match(app, /await saveTechniquesAtomically\(changed\)/, "Les parcours ne sont pas modifiés dans une transaction groupée");
  assert.match(app, /async function renderLearningPaths\(\)/, "Vue globale des relations absente");
});
check("Audit de lecture des PDF et vidéos", () => {
  assert.match(app, /async function mountPdfViewer\(host,blob,title=/, "Lecteur PDF intégré absent");
  assert.match(app, /data-pdf-prev/, "Navigation PDF absente");
  assert.match(app, /data-pdf-zoom-in/, "Zoom PDF absent");
  assert.match(app, /pdfjsLib\.getDocument\(\{data\}\)/, "Chargement PDF.js absent");
  assert.match(app, /controls playsinline preload="metadata"/, "Lecture vidéo adaptée au mobile absente");
  assert.match(app, /createViewObjectURL\(primaryVideo\.blob\)/, "Lecture de la vidéo locale absente");
  assert.match(app, /const activePdfDocuments=new Set\(\),activePdfLoadingTasks=new Set\(\)/, "Suivi des documents et chargements PDF absent");
  assert.match(app, /function cleanupPdfViewers\(\)/, "Fermeture des lecteurs PDF absente");
  assert.match(app, /activePdfLoadingTasks\.add\(loadingTask\)/, "Chargement PDF non annulable absent");
  assert.match(app, /if\(!host\.isConnected\|\|currentView!=="detail"\)return/, "Les chargements PDF ne vérifient pas si leur vue est encore active");
  assert.match(app, /catch\(e\)\{if\(!host\.isConnected\|\|currentView!=="detail"\)return;host\.innerHTML=fallback/, "Le fallback PDF ne doit pas recréer un média après fermeture de la fiche");
  assert.match(app, /Lecture intégrée indisponible/, "Solution de repli PDF absente");
});
check("Libération des URL médias lors des changements de vue", () => {
  assert.match(app, /const viewObjectUrls=new Map\(\)/, "Registre des URL médias absent");
  assert.match(app, /function createViewObjectURL\(blob\)/, "Création suivie des URL médias absente");
  assert.match(app, /function revokeViewObjectURLs\(view\)/, "Libération des URL médias absente");
  assert.ok(app.includes('if(currentView!==view){if(currentView==="detail")cleanupPdfViewers();revokeViewObjectURLs(currentView);'), "La navigation ne libère pas les URL de la vue quittée");
  assert.match(app, /revokeViewObjectURLs\("library"\)/, "Le rafraîchissement de bibliothèque ne libère pas ses anciennes miniatures");
  assert.match(app, /revokeViewObjectURLs\("detail"\)/, "Le changement de fiche ne libère pas les anciens médias");
  assert.match(app, /createViewObjectURL\(blob\)/, "Le lien PDF de secours n'utilise pas le registre de nettoyage");
  assert.match(app, /function downloadBlob\(blob,name\).*URL\.createObjectURL\(blob\)/, "L'URL de téléchargement doit conserver son nettoyage autonome");
  assert.equal((app.match(/URL\.createObjectURL/g)||[]).length, 2, "Des URL médias échappent au registre de libération");
});
check("Optimisation du calcul des techniques liées", () => {
  const start=app.indexOf("async function openDetail("),end=app.indexOf("let currentDetailId=null",start),fn=app.slice(start,end);
  assert.match(fn, /const allTechniques=await allTech\(\),currentTokens=new Set\(techniqueSimilarityText\(t\)\)/, "Les techniques liées ne réutilisent pas les données et les mots-clés");
  assert.match(fn, /const learningAll=allTechniques/, "Les relations pédagogiques déclenchent une seconde lecture IndexedDB");
  assert.doesNotMatch(fn, /const currentTokens=new Set\(techniqueSimilarityText\(t\)\)/, "Les mots-clés de la fiche sont recalculés pour chaque candidate");
});
check("Protection des données IndexedDB", () => {
  assert.match(app, /const DB_NAME = ["']wukong-local-v1["']/, "Nom de base IndexedDB inattendu");
  assert.match(app, /const CATEGORIES[\s\S]*?const DB_NAME = ["']wukong-local-v1["'], STORE = ["']techniques["'], DOC_STORE = ["']documents["'], JOB_STORE = ["']importJobs["']/, "Noms des magasins IndexedDB inattendus");
  assert.match(app, /indexedDB\.open\(DB_NAME,4\)/, "Ouverture de la base IndexedDB absente");
  assert.match(app, /CHUNK_STORE = ["']importChunks["']/, "Magasin temporaire des morceaux absent");
  assert.match(app, /createIndex\(["']byJobRole["']/, "Index des morceaux par fichier absent");
  assert.match(app, /async function persistBlobInChunks/, "Stockage progressif des fichiers absent");
  assert.match(app, /async function loadChunkedFile/, "Reconstitution à la demande des fichiers absente");
  assert.match(app, /await entry\.getData\(sink\)/, "Extraction ZIP vers le stockage temporaire absente");
  assert.match(app, /async function deleteImportChunks/, "Nettoyage des morceaux temporaires absent");
  assert.match(app, /createObjectStore\(STORE,\{keyPath:["']id["']\}\)/, "Création du magasin des techniques absente");
  assert.match(app, /createObjectStore\(DOC_STORE,\{keyPath:["']id["']\}\)/, "Création du magasin des documents absente");
  assert.match(app, /createObjectStore\(JOB_STORE,\{keyPath:["']id["']\}\)/, "Création du magasin des imports absente");
  assert.doesNotMatch(app, /indexedDB\.deleteDatabase\s*\(/, "Suppression globale de la base détectée");
  assert.doesNotMatch(app, /objectStore\(["'][^"']+["']\)\.clear\s*\(/, "Effacement global d'un magasin détecté");
});
check("Écritures IndexedDB confirmées après commit", () => {
  assert.match(app, /function committedStoreRequest\(/, "Helper transactionnel absent");
  assert.match(app, /transaction\.oncomplete=/, "La fin de transaction n'est pas attendue");
  assert.match(app, /const saveTech=t=>committedStoreRequest\(STORE,"readwrite"/, "saveTech n'utilise pas le helper transactionnel");
  assert.match(app, /const saveDoc=d=>committedStoreRequest\(DOC_STORE,"readwrite"/, "saveDoc n'utilise pas le helper transactionnel");
  assert.match(app, /const saveJob=j=>committedStoreRequest\(JOB_STORE,"readwrite"/, "saveJob n'utilise pas le helper transactionnel");
});
check("Sauvegarde et restauration en deux phases", () => {
  assert.match(app, /async function exportBackup\(\)/, "Export de sauvegarde absent");
  assert.match(app, /function blobToDataURL\(blob\).*reader\.onerror=/, "Gestion des erreurs de lecture des médias absente");
  assert.match(app, /async function importBackup\(file\)/, "Restauration absente");
  assert.match(app, /const plannedTech=\[\],plannedDocs=\[\]/, "Validation préalable des éléments absente");
  assert.match(app, /db\.transaction\(\[STORE,DOC_STORE\],"readwrite"\)/, "Restauration atomique multi-magasins absente");
  assert.match(app, /if\(!confirm\(message\)\)/, "Confirmation avant restauration absente");
});
check("File d'import remplacée uniquement après préparation réussie", () => {
  const prep = app.slice(app.indexOf("async function prepareBatch()"), app.indexOf("async function restoreBatchQueue()"));
  assert.ok(prep.includes("await commitPreparedBatch(batchQueue,previous)"), "Le nouveau lot et l'ancienne file ne sont pas validés atomiquement");
  assert.match(prep, /catch\(e\).*ancienne file a été conservée/s, "La restauration de l'ancienne file après erreur est absente");
  assert.match(app, /async function deleteJobsAtomically\(ids\)/, "Remplacement atomique de l'ancienne file absent");
});
check("Fusion des bilans d’un même lot sans perte de résultats ni de manifeste", () => {
 const start=app.indexOf("function mergeBatchReportEntries("),end=app.indexOf("function calculateBatchIntegrity(",start);
 assert.ok(start>=0&&end>start,"Fonctions de fusion et persistance des bilans introuvables");
 const source=app.slice(start,end);
 const storage=new Map();
 const context={localStorage:{getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)},loadBatchImportHistory:()=>JSON.parse(storage.get("wukong-batch-import-history-v1")||"[]"),console};
 vm.runInNewContext(source+"\nglobalThis.persistBatchImportReport=persistBatchImportReport;",context);
 const previous={batchId:"lot-a",createdAt:1,updatedAt:10,input:{extracted:2,queueItems:2},manifest:[{id:"src-1",name:"video-1.mp4"},{id:"src-2",name:"fiche-2.pdf"}],results:[{id:"job-1",status:"saved",label:"Fiche enregistrée"}]};
 storage.set("wukong-batch-import-history-v1",JSON.stringify([previous]));
 storage.set("wukong-last-batch-import-report",JSON.stringify({batchId:"lot-b",results:[{id:"other-job",status:"saved"}]}));
 const resumed={batchId:"lot-a",createdAt:1,updatedAt:20,input:{extracted:2,queueItems:2},manifest:[{id:"src-1",result:"saved"}],results:[{id:"job-2",status:"duplicate",label:"Doublon"}]};
 assert.equal(context.persistBatchImportReport(resumed),true,"La sauvegarde du lot repris doit réussir");
 const history=JSON.parse(storage.get("wukong-batch-import-history-v1"));
 const saved=history.find(item=>item.batchId==="lot-a");
 assert.deepEqual(saved.results.map(item=>item.id),["job-1","job-2"],"Un résultat historique doit être conservé lors de la reprise");
 assert.deepEqual(saved.manifest.map(item=>item.id),["src-1","src-2"],"Les sources non présentes dans le nouvel instantané doivent être conservées");
 assert.equal(saved.results.find(item=>item.id==="job-1").status,"saved");
 assert.equal(saved.results.find(item=>item.id==="job-2").status,"duplicate");
 const last=JSON.parse(storage.get("wukong-last-batch-import-report"));
 assert.deepEqual(last.results.map(item=>item.id),["job-1","job-2"],"Le dernier bilan doit être le bilan fusionné complet");
});
check("Bilan détaillé et persistant de chaque import en masse", () => {
  assert.match(app, /function persistBatchImportReport\(report\)/, "Le bilan doit être sauvegardé après chaque résultat");
  assert.match(app, /recordImportResult\(q,"saved"/, "Une nouvelle fiche doit avoir un résultat explicite");
  assert.match(app, /recordImportResult\(q,"duplicate"/, "Un doublon ou rattachement doit être distingué d'une nouvelle fiche");
  assert.match(app, /recordImportResult\(queueItem,[\s\S]*?"review":"error"/, "Une vérification manuelle doit être distinguée d'une erreur réelle");
  assert.match(html, /id="batchImportReport"/, "Une zone de bilan détaillé doit être visible");
  assert.match(app, /report\.results\.filter\(x=>x\.status==="saved"\)/, "Le nombre de fiches enregistrées doit provenir des résultats individuels");
});
check("Comptage exact des PDF ambigus et manifest du ZIP", () => {
  const prep = app.slice(app.indexOf("async function prepareBatch()"), app.indexOf("async function restoreBatchQueue()"));
  assert.match(prep, /if\(pm\.ambiguous&&Array\.isArray\(pm\.candidates\)\)[\s\S]*?usedPdfs\.add\(candidate\)/, "Les PDF ambigus doivent rester attachés à leur vidéo et ne pas devenir des éléments isolés supplémentaires");
  assert.match(prep, /const orphanPdfs=pdfs\.filter\(file=>!usedPdfs\.has\(file\)\)/, "Seuls les PDF réellement non associés doivent devenir des éléments isolés");
  assert.equal((prep.match(/if\(batchQueue\.length>unique\.length\)throw new Error\("Anomalie de comptage/g)||[]).length, 2, "Les deux parcours de préparation doivent vérifier le total après ajout de tous les éléments du lot");
  assert.match(prep, /queueItems:batchQueue\.length/, "Le nombre final d’éléments de file doit être mémorisé pour comparaison avec les fichiers extraits");
  assert.match(app, /report\.input\?\.queueItems/, "Le bilan doit afficher le nombre d’éléments réellement créés dans la file");
  assert.match(prep, /batchInputCounts:\{extracted:unique\.length,videos:videos\.length,pdfs:pdfs\.length,texts:texts\.length\}/, "Le nombre de fichiers extraits doit être conservé dans chaque tâche");
  assert.equal((prep.match(/batchInputCounts:\{extracted:unique\.length/g)||[]).length, 3, "Les métadonnées de comptage doivent être présentes pour les vidéos et les deux cas de PDF isolés");
});
check("Fiche importée et état de file enregistrés ensemble", () => {
  assert.match(app, /async function commitImportedQueueItem\(q,technique=null,reportResult=null\)/, "Commit fiche + file + résultat attendu absent");
  assert.match(app, /transaction\.objectStore\(JOB_STORE\)\.put\(next\)/, "État importé non écrit dans la transaction");
});
check("Délais et reprises des appels Gemini", () => {
  assert.match(app, /async function fetchWithTimeout\(/, "Délai réseau Gemini absent");
  assert.match(app, /async function geminiGenerateWithRetry\(/, "Reprises des erreurs temporaires Gemini absentes");
  assert.match(app, /Gemini HTTP 504/, "Délai dépassé non distingué");
  assert.match(app, /if\(response\.status===429\)throw error/, "Un quota HTTP 429 ne doit pas être retenté inutilement");
  assert.match(app, /signal\?\.aborted\|\|\/Gemini HTTP 429\//, "Le gestionnaire de reprise doit propager immédiatement les erreurs 429");
  assert.match(app, /quotaLimited=true;batchAnalysisPauseRequested=true/, "La file Gemini doit se mettre en pause automatiquement après un quota");
  assert.match(app, /if\(quotaLimited\)break/, "La file ne doit pas envoyer les PDF suivants après un quota");
  assert.match(app, /async function analyzePdfWithGemini\(file,key,signal\)/, "Analyse PDF avec interruption absente");
  assert.match(app, /async function geminiDeletePdf\(file,key\)/, "Nettoyage des fichiers PDF temporaires absent");
});
check("Restauration de sauvegarde guidée", () => {
  assert.match(app, /async function importBackup\(file\)[\s\S]*const status=\$\("#backupStatus"\)/, "Statut de restauration absent");
  assert.match(app, /JSON invalide/, "Erreur JSON explicite absente");
  assert.match(app, /Vérification des fiches/, "Progression de vérification absente");
  assert.match(app, /Restauration terminée/, "Confirmation de restauration absente");
  assert.match(app, /Restauration Wukong impossible/, "Gestion d'erreur de restauration absente");
});
check("Export de sauvegarde guidé", () => {
  assert.match(app, /async function exportBackup\(\).*backupStatus/s, "Export avec progression absent");
  assert.match(app, /approximate>200\*1024\*1024/, "Avertissement de sauvegarde volumineuse absent");
  assert.match(app, /finally\{if\(button\)\{button\.disabled=false/, "Bouton export non réactivé");
  assert.match(html, /id="backupStatus"/, "Zone de statut de sauvegarde absente");
});
check("Validation de signature des PDF avant stockage", () => {
  assert.match(app, /async function validatePdfFile\(file\)/, "Validation PDF absente");
  assert.match(app, /header\.includes\("%PDF-"\)/, "Contrôle de signature PDF absent");
  assert.match(app, /const validation=await validatePdfFile\(file\)/, "Import de document fédéral non protégé");
  assert.match(app, /validation=await validatePdfFile\(pdfFile\)/, "Préparation de lot non protégée");
  assert.match(app, /const pdfFile=await loadChunkedFile\(q\.pdf\),validation=await validatePdfFile\(pdfFile\)/, "Rattachement PDF isolé non protégé");
});
check("Audit final V10.59 à V10.87", () => {
  assert.match(app, /validateRestoredPdfBlob/, "Contrôle des PDF de sauvegarde absent");
  assert.match(app, /quotaKnown/, "Repli si quota navigateur indisponible absent");
  assert.match(app, /pixelBudget=16000000/, "Limite mémoire canvas PDF absente");
  assert.match(app, /aria-live","polite"/, "Annonce accessible du rendu PDF absente");
  assert.match(app, /role","alert"/, "Alerte accessible PDF absente");
  const appVersion=html.match(/version\s+(\d+)\.(\d+)/i);
  assert.ok(appVersion, "Version affichée dans index.html introuvable");
  assert.ok(sw.includes("wukong-shell-v"+appVersion[1]+"-"+appVersion[2]), "Cache PWA non synchronisé avec la version affichée");
});
await checkAsync("Comparaison des PDF sans chargement intégral en mémoire", async () => {
  const start = app.indexOf("async function blobsHaveSameContent(");
  const end = app.indexOf("async function findExistingPdfByContent(", start);
  assert.ok(start >= 0 && end > start, "Comparateur de contenu PDF introuvable");
  const context = {};
  vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.blobsHaveSameContent = blobsHaveSameContent;", context);
  const compare = context.blobsHaveSameContent;
  const bytes = new Uint8Array(2 * 1024 * 1024 + 37);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const altered = bytes.slice(); altered[altered.length - 1] ^= 1;
  let largestRead = 0;
  const fakeBlob = data => ({
    size: data.length,
    slice(start, end) {
      largestRead = Math.max(largestRead, end - start);
      const part = data.slice(start, end);
      return { arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
    }
  });
  assert.equal(await compare(fakeBlob(bytes), fakeBlob(bytes.slice())), true, "Deux PDF identiques ne sont pas reconnus");
  assert.equal(await compare(fakeBlob(bytes), fakeBlob(altered)), false, "Deux PDF différents sont confondus");
  assert.equal(await compare(fakeBlob(bytes), fakeBlob(bytes.slice(0, -1))), false, "Deux PDF de tailles différentes sont confondus");
  assert.ok(largestRead <= 1024 * 1024, "La comparaison lit plus de 1 Mio à la fois");
});
check("Rattachement PDF déjà présent sans seconde tentative", () => {
  const start = app.indexOf("async function attachOrphanPdfToTechnique(");
  const end = app.indexOf("async function ", start + 10);
  const fn = app.slice(start, end);
  assert.ok(fn.includes('toast("PDF déjà présent dans cette fiche.");return;'), "Le traitement ne s'arrête pas après détection d'un PDF déjà présent");
  assert.match(fn, /q\._storageFiles=\{pdf:q\.pdf\};await commitImportedQueueItem\(q,null\)/, "Le PDF déjà présent doit être marqué terminé et nettoyé via le commit transactionnel");
  assert.match(fn, /await commitImportedQueueItem\(q,added\?target:null\)/, "Le rattachement du PDF à une fiche doit être atomique avec l’état de la file");
});
check("Suppression d'une fiche sans liens pédagogiques orphelins", () => {
  assert.match(app, /async function deleteTechniqueAndRelations\(id\)/, "Suppression coordonnée des relations absente");
  const start = app.indexOf("async function deleteTechniqueAndRelations(");
  const end = app.indexOf("async function openDetail(", start);
  const fn = app.slice(start, end);
  assert.match(fn, /db\.transaction\(STORE,"readwrite"\)/, "Nettoyage des relations non transactionnel");
  assert.match(fn, /String\(link\.id\)===String\(id\)/, "Les liens entrants ne sont pas identifiés");
  assert.match(fn, /store\.delete\(id\)/, "La suppression de la fiche n'est pas incluse à la transaction");
  assert.match(fn, /store\.put\(t\)/, "Les fiches liées ne sont pas mises à jour");
  assert.match(app, /await deleteTechniqueAndRelations\(id\)/, "Le bouton de suppression n'utilise pas le nettoyage coordonné");
});
check("Partage volontaire des PDF entre plusieurs fiches", () => {
  assert.match(app, /Veux-tu malgré tout le rattacher aussi à/, "La possibilité de partager un PDF déjà présent dans une autre fiche est absente");
  assert.match(app, /sans créer un doublon dans la fiche cible/, "La confirmation de partage ne précise pas la prévention du doublon local");
  assert.match(app, /function appendNewMedia\(target,media\)/, "Le mécanisme de rattachement sans écrasement est absent");
});
check("Nettoyage de tous les PDF sélectionnés après validation", () => {
  assert.match(app, /async function cleanupImportedQueueChunks\(q,extraMetas=\[\]\)/, "Le nettoyage doit accepter tous les PDF sélectionnés");
  assert.match(app, /extraPdfMetas=Array\.isArray\(storageFiles\?\.pdfs\)\?storageFiles\.pdfs\.slice\(\)/, "Les métadonnées des PDF multiples doivent être conservées avant commit");
  assert.match(app, /await cleanupImportedQueueChunks\(q,extraPdfMetas\)/, "Tous les PDF doivent être nettoyés après validation atomique");
  assert.match(app, /\.\.\.\(q\.pdfs\|\|\[\]\)/, "Le nettoyage au redémarrage doit inclure tous les PDF sélectionnés");
});
check("Nettoyage différé des morceaux après import validé", () => {
  assert.match(app, /async function cleanupImportedQueueChunks\(q,extraMetas=\[\]\)/, "Le nettoyage différé des fichiers temporaires importés est absent");
  assert.match(app, /const completed=jobs\.filter\(q=>q\.imported\);for\(const q of completed\)\{[\s\S]*?cleanupImportedQueueChunks\(q\)/, "La reprise doit finaliser les imports terminés après avoir vérifié le bilan");
  assert.match(app, /\.\.\.\(q\.pdfCandidates\|\|\[\]\)\.map\(candidate=>candidate\.meta\)/, "Les PDF candidats temporaires ne sont pas inclus dans le nettoyage différé");
});
check("Validation asynchrone de l’import et reprise", () => {
  assert.match(app, /async function commitImportedQueueItem\(q,technique=null,reportResult=null\)\s*\{/, "La validation transactionnelle doit aussi conserver le résultat attendu");
  assert.match(app, /transaction\.oncomplete=\(\)=>\{if\(settled\)return;settled=true;resolve\(\);\}/, "La file doit être marquée importée après validation de la transaction");
  const recoveryStart = app.indexOf("async function restoreBatchQueue()");
  const recoveryEnd = app.indexOf("async function clearBatchQueue()", recoveryStart);
  const recovery = app.slice(recoveryStart, recoveryEnd);
  assert.match(recovery, /q\.state="interrupted"/, "Les travaux interrompus doivent être marqués et conservés");
  assert.doesNotMatch(recovery, /deleteImportChunks\(q\.id\);await deleteJob\(q\.id\)/, "La reprise ne doit pas supprimer les fichiers incomplets automatiquement");
  assert.match(recovery, /await saveJob\(q\)/, "L’état interrompu doit être persisté");
  assert.match(app, /state:"ready"/, "Les éléments prêts doivent être persistés avant de remplacer l’ancienne file");
  assert.match(app, /for\(const old of previous\)store\.put\(\{\.\.\.old,state:"retired"\}\)/, "Les anciens lots doivent rester identifiés jusqu’à leur nettoyage explicite");
  assert.match(app, /async function cleanupRetiredImportJobs\(items\)[\s\S]*await deleteImportChunks\(item\.id\);await deleteJob\(item\.id\)/, "Le nettoyage des anciens lots doit supprimer les morceaux avant leur enregistrement");
  assert.match(app, /q\.state!=="retired"/, "Les anciens lots ne doivent pas réapparaître dans la file utilisateur");
  assert.match(app, /for\(const q of \[\.\.\.batchQueue\]\)\{try\{await deleteImportChunks\(q\.id\);await deleteJob\(q\.id\)/, "Le vidage manuel doit supprimer les morceaux avant l’enregistrement");
});
check("V10.177 — conserver le chemin relatif des sources ZIP", () => {
  const start = app.indexOf("function buildBatchSourceManifest(");
  const end = app.indexOf("\nfunction mergeBatchReportEntries(", start);
  assert.ok(start >= 0 && end > start, "Impossible d’isoler la construction du manifeste");
  const context = {};
  vm.runInNewContext(app.slice(start, end) + "\nglobalThis.buildBatchSourceManifest = buildBatchSourceManifest;", context);
  const video = { name: "Technique 01.mp4", type: "video/mp4", size: 100, webkitRelativePath: "Archive.zip/Combat/Technique 01.mp4", wukongArchiveName: "Archive.zip" };
  const pdf = { name: "Technique 01.pdf", type: "application/pdf", size: 50, webkitRelativePath: "Archive.zip/Combat/Technique 01.pdf", wukongArchiveName: "Archive.zip" };
  const ids = new Map([[video, "source-1"], [pdf, "source-2"]]);
  const manifest = context.buildBatchSourceManifest([video, pdf], [], ids);
  assert.equal(manifest[0].relativePath, "Combat/Technique 01.mp4", "Le chemin interne de la vidéo doit être conservé");
  assert.equal(manifest[1].relativePath, "Combat/Technique 01.pdf", "Le chemin interne du PDF doit être conservé");
  assert.equal(manifest[0].archiveName, "Archive.zip", "L’archive d’origine doit être identifiable");
  assert.equal(manifest[1].archiveName, "Archive.zip", "L’archive d’origine du PDF doit être identifiable");
});

check("Association vidéo/PDF — chemins ZIP et noms répétés", () => {
  const start = app.indexOf("function batchStem(");
  const end = app.indexOf("\nasync function extractPdfText(", start);
  assert.ok(start >= 0 && end > start, "Impossible d’isoler les fonctions de rapprochement");
  const source = app.slice(start, end) + "\nglobalThis.matchingFile = matchingFile;";
  const context = {};
  vm.runInNewContext(source, context);
  const video = { name: "Technique 01.mp4", webkitRelativePath: "archive.zip/Technique 01.mp4", wukongArchiveId: "archive-1" };
  const exactPdf = { name: "Technique 01.pdf", webkitRelativePath: "archive.zip/Technique 01.pdf", wukongArchiveId: "archive-1" };
  const result = context.matchingFile(video, [exactPdf]);
  assert.equal(result.file, exactPdf, "Une paire vidéo/PDF de même chemin et même base doit être reconnue");
  assert.equal(result.ambiguous, undefined, "Une paire exacte ne doit pas être déclarée ambiguë");
  const otherFolderPdf = { name: "Technique 01.pdf", webkitRelativePath: "archive.zip/autre/Technique 01.pdf", wukongArchiveId: "archive-1" };
  const otherArchivePdf = { name: "Technique 01.pdf", webkitRelativePath: "archive.zip/Technique 01.pdf", wukongArchiveId: "archive-2" };
  const duplicateResult = context.matchingFile(video, [otherFolderPdf, exactPdf]);
  assert.equal(duplicateResult.file, exactPdf, "Les noms répétés dans d’autres dossiers ne doivent pas rendre la paire locale ambiguë");
  const isolated = context.matchingFile(video, [otherArchivePdf]);
  assert.equal(isolated.file, null, "Deux ZIP distincts ne doivent jamais être associés entre eux");
});

check("Correction manuelle des associations PDF ambiguës", () => {
  assert.match(app, /candidates:hits/, "Les candidats de correspondances exactes ambiguës ne sont pas conservés");
  assert.match(app, /candidates:folderHits/, "Les candidats du même dossier ne sont pas conservés");
  assert.match(app, /candidates:close\.map\(x=>x\.file\)/, "Les candidats de noms proches ne sont pas conservés");
  assert.match(app, /pdfCandidates\.push\(\{name:candidate\.name,size:candidate\.size,role,sourceId:sourceIds\.get\(candidate\)\|\|null,meta:stored\}\)/, "Les PDF candidats ne sont pas stockés en morceaux");
  assert.match(app, /usedPdfs\.add\(candidate\);pdfCandidates\.push/, "Les PDF candidats ne doivent pas être dupliqués comme PDF orphelins");
  assert.match(app, /data-pdf-candidate=/, "Le sélecteur manuel de PDF est absent");
  assert.match(app, /q\.pdfAmbiguous=selected\.length===0;q\.pdfNeedsConfirmation=selected\.length>0;q\.pdfMatchMethod=selected\.length>1\?"sélection manuelle de plusieurs PDF":"choix manuel"/, "La sélection d'un ou plusieurs PDF doit lever l'ambiguïté avec confirmation obligatoire");
  assert.match(app, /await cleanupImportedQueueChunks\(q,extraPdfMetas\)/, "Le nettoyage des PDF candidats après import est absent");
  assert.match(app, /type="checkbox" data-pdf-candidate=/, "La sélection multiple de PDF par cases à cocher est absente");
  assert.match(app, /querySelectorAll\('\[data-pdf-candidate=/, "La lecture des PDF cochés est absente");
  assert.match(app, /q\.pdfs=selected;q\.pdf=selected\[0\]\|\|null/, "Les PDF sélectionnés ne sont pas conservés comme liste");
  assert.match(app, /texts\.join\("\\\\n\\\\n"\)/, "Le texte des PDF multiples n'est pas combiné pour l'analyse");
  assert.match(app, /for\(const meta of pdfMetas\)q\.pdfs\.push\(await loadChunkedFile\(meta\)\)/, "L'import ne recharge pas tous les PDF sélectionnés");
      assert.match(app, /for\(const entry of pdfMatches\)if\(!entry\.match\)media\.push/, "L’enregistrement doit rattacher tous les PDF sans doublon");
  assert.match(app, /sharedPdfFiles\.add\(entry\.file\);media\.push/, "Un PDF déjà présent ne doit être partagé qu’après confirmation explicite");
  assert.match(app, /delete next\.pdfs/, "Les fichiers PDF reconstitués ne doivent pas être recopiés dans la file persistée");
  assert.match(app, /q\.pdfCandidates\?\.length&&!q\.imported/, "La sélection multiple doit rester visible après le premier choix");
});
check("Ajout de médias sans faux doublons de même nom et taille", () => {
  assert.match(app, /async function appendNewMediaByContent\(target,media\)/, "Comparaison exacte des médias importés absente");
  assert.match(app, /await appendNewMediaByContent\(videoMatch,additions\)/, "Le complément d'une fiche existante doit comparer le contenu exact");
  assert.match(app, /await appendNewMediaByContent\(similar\.item,media\)/, "Le rattachement à une fiche similaire doit comparer le contenu exact");
  assert.match(app, /await blobsHaveSameContent\(current\.blob,entry\.blob\)/, "Deux fichiers de même nom mais de contenu différent ne doivent pas être confondus");
  assert.match(app, /sharedPdfFiles=new Set\(\)/, "Le partage volontaire des PDF déjà présents doit être suivi explicitement");
  assert.match(app, /Veux-tu aussi le partager avec/, "Le partage d’un PDF entre plusieurs techniques doit demander une confirmation explicite");
  assert.match(app, /await appendNewMediaByContent\(target,\[\{name:pdfFile\.name/, "Le rattachement d’un PDF orphelin doit comparer les octets au lieu de se fier au nom");
  assert.match(app, /await commitImportedQueueItem\(q,item,\{status:"saved",label:"Nouvelle fiche enregistrée"\}\);existing\.push\(item\)/, "Les fiches créées pendant le lot doivent être ajoutées immédiatement à la liste anti-doublons");
});
await checkAsync("Comparaison réelle des octets pour le rattachement de médias", async () => {
  const start = app.indexOf("async function blobsHaveSameContent(");
  const blobEnd = app.indexOf("async function findExistingPdfByContent(", start);
  const appendStart = app.indexOf("async function appendNewMediaByContent(");
  const appendEnd = app.indexOf("function appendNewMedia(target,media)", appendStart);
  assert.ok(start >= 0 && blobEnd > start && appendStart >= 0 && appendEnd > appendStart, "Comparateur ou ajout de médias introuvable");
  const context = {};
  vm.runInNewContext(app.slice(start, blobEnd) + String.fromCharCode(10) + app.slice(appendStart, appendEnd) + String.fromCharCode(10) + "globalThis.appendNewMediaByContent = appendNewMediaByContent;", context);
  const bytesA = Uint8Array.from([1, 2, 3, 4]);
  const bytesB = Uint8Array.from([1, 2, 3, 5]);
  const fakeBlob = (bytes) => ({
   size: bytes.length,
   slice(from, to) {
    const part = bytes.slice(from, to);
    return { arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
   }
  });
  const target = { media: [{ name: "même-nom.pdf", type: "application/pdf", blob: fakeBlob(bytesA) }] };
  const added = await context.appendNewMediaByContent(target, [{ name: "même-nom.pdf", type: "application/pdf", blob: fakeBlob(bytesB) }]);
  assert.equal(added, 1, "Deux fichiers de même nom et taille mais de contenu différent doivent être conservés");
  const duplicate = await context.appendNewMediaByContent(target, [{ name: "copie.pdf", type: "application/pdf", blob: fakeBlob(bytesA) }]);
  assert.equal(duplicate, 0, "Un média de contenu strictement identique ne doit pas être dupliqué");
 });
check("Suppression individuelle de la file sans perte en cas d’échec", () => {
  const start = app.indexOf("async function removeBatchQueueItem(");
  const end = app.indexOf("function restoreFile(", start);
  assert.ok(start >= 0 && end > start, "Suppression individuelle introuvable");
  const fn = app.slice(start, end);
  assert.match(fn, /await deleteImportChunks\(id\);await deleteJob\(id\)/, "Les morceaux doivent être supprimés avant l’enregistrement de file");
  assert.match(fn, /catch\(error\)[\s\S]*l’élément reste dans la file/, "En cas d’échec, l’élément doit rester récupérable et afficher un message");
});
await checkAsync("Suppression individuelle : échec puis reprise sans perte", async () => {
  const start = app.indexOf("async function removeBatchQueueItem(");
  const end = app.indexOf("function restoreFile(", start);
  assert.ok(start >= 0 && end > start, "Fonction de suppression introuvable");
  const source = app.slice(start, end) + String.fromCharCode(10) + "globalThis.removeBatchQueueItem = removeBatchQueueItem;";
  const events = [];
  let fail = true;
  const context = {
    batchQueue: [{ id: "job-remove", video: { name: "test.mp4" } }],
    confirm: () => true,
    deleteImportChunks: async (id) => {
      events.push("chunks:" + id);
      if (fail) throw new Error("simulated storage error");
    },
    deleteJob: async (id) => { events.push("job:" + id); },
    renderBatchPreview: async () => {},
    toast: () => {},
    console: { warn() {} },
    $: () => ({ textContent: "", hidden: false })
  };
  vm.runInNewContext(source, context);
  await context.removeBatchQueueItem("job-remove");
  assert.equal(context.batchQueue.length, 1, "Le travail doit rester dans la file après l’échec du nettoyage");
  assert.deepEqual(events, ["chunks:job-remove"], "L’enregistrement ne doit pas être supprimé si les morceaux restent");
  fail = false;
  await context.removeBatchQueueItem("job-remove");
  assert.deepEqual(events, ["chunks:job-remove", "chunks:job-remove", "job:job-remove"], "La reprise doit nettoyer les morceaux avant l’enregistrement");
  assert.equal(context.batchQueue.length, 0, "Le travail doit disparaître après le nettoyage réussi");
});
await checkAsync("Détection des doublons vidéo ajoutés plus tôt dans le même lot", async () => {
  const blobStart = app.indexOf("async function blobsHaveSameContent(");
  const blobEnd = app.indexOf("async function findExistingPdfByContent(", blobStart);
  const videoStart = app.indexOf("async function findExistingVideoByIdentity(", blobEnd);
  const videoEnd = app.indexOf("async function commitImportedQueueItem(", videoStart);
  assert.ok(blobStart >= 0 && blobEnd > blobStart && videoStart > blobEnd && videoEnd > videoStart, "Comparateur ou détection vidéo introuvable");
  const source = app.slice(blobStart, blobEnd) + String.fromCharCode(10) + app.slice(videoStart, videoEnd) + String.fromCharCode(10) + "globalThis.findExistingVideoByIdentity = findExistingVideoByIdentity;";
  const context = { normalizeSearchText: value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() };
  vm.runInNewContext(source, context);
  const bytes = Uint8Array.from([9, 8, 7, 6]);
  const fakeBlob = data => ({ size: data.length, slice(from, to) {
    const part = data.slice(from, to);
    return { arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
  }});
  const file = Object.assign(fakeBlob(bytes), { name: "same-video.mp4", type: "video/mp4" });
  const existing = [];
  assert.equal(await context.findExistingVideoByIdentity(existing, file), null, "Une bibliothèque vide ne doit pas produire de doublon");
  const justImported = { id: "created-earlier", name: "Première fiche", media: [{ name: file.name, role: "video-original", type: file.type, blob: fakeBlob(bytes) }] };
  existing.push(justImported);
  assert.equal(await context.findExistingVideoByIdentity(existing, file), justImported, "Une fiche importée plus tôt dans le même lot doit être reconnue");
  const changed = Object.assign(fakeBlob(Uint8Array.from([9, 8, 7, 5])), { name: file.name, type: file.type });
  assert.equal(await context.findExistingVideoByIdentity(existing, changed), null, "Une vidéo différente de même nom et taille ne doit pas être confondue");
  assert.match(app, /await commitImportedQueueItem\(q,item,\{status:"saved",label:"Nouvelle fiche enregistrée"\}\);existing\.push\(item\)/, "L’import doit actualiser sa liste anti-doublons après chaque nouvelle fiche");
});
await checkAsync("Vidage global : conserver les éléments non nettoyés et reprendre", async () => {
  const start = app.indexOf("async function clearBatchQueue()");
  const end = app.indexOf("async function analyzeBatchPdfWithGemini(", start);
  assert.ok(start >= 0 && end > start, "Fonction de vidage global introuvable");
  const source = app.slice(start, end) + String.fromCharCode(10) + "globalThis.clearBatchQueue = clearBatchQueue;";
  const events = [];
  let failOn = "job-2";
  const context = {
    batchQueue: [{ id: "job-1" }, { id: "job-2" }, { id: "job-3" }],
    confirm: () => true,
    deleteImportChunks: async (id) => {
      events.push("chunks:" + id);
      if (id === failOn) throw new Error("simulated storage error");
    },
    deleteJob: async (id) => { events.push("job:" + id); },
    renderBatchPreview: async () => {},
    toast: () => {},
    console: { warn() {} },
    $: () => ({ textContent: "", hidden: false, disabled: false, innerHTML: "" })
  };
  vm.runInNewContext(source, context);
  await context.clearBatchQueue();
  assert.deepEqual(context.batchQueue.map(item => item.id), ["job-2", "job-3"], "Les éléments déjà nettoyés doivent disparaître, les autres rester visibles");
  assert.deepEqual(events, ["chunks:job-1", "job:job-1", "chunks:job-2"], "Un travail ne doit être supprimé qu’après ses morceaux");
  failOn = "";
  await context.clearBatchQueue();
  assert.deepEqual(events.slice(3), ["chunks:job-2", "job:job-2", "chunks:job-3", "job:job-3"], "La seconde tentative doit finir le nettoyage dans l’ordre sécurisé");
  assert.equal(context.batchQueue.length, 0, "La file doit être vide après la reprise réussie");
});
check("Associations ZIP testées sur des noms réels", () => {
  const start = app.indexOf("function batchStem(");
  const end = app.indexOf("async function extractPdfText(", start);
  assert.ok(start >= 0 && end > start, "Fonctions d'association ZIP introuvables");
  const context = {};
  vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.matchingFile = matchingFile;", context);
  const match = context.matchingFile;
  const exact = match(
    { name: "Projection-sacrifice-video.mp4", webkitRelativePath: "Lot/Projection-sacrifice-video.mp4" },
    [{ name: "Projection-sacrifice-fiche.pdf", webkitRelativePath: "Lot/Projection-sacrifice-fiche.pdf" }]
  );
  assert.equal(exact.file?.name, "Projection-sacrifice-fiche.pdf", "Les mots communs ne sont pas reconnus");
  assert.equal(exact.needsConfirmation, true, "Une correspondance par similarité doit être confirmée");
  const repeatedGenericName = match(
    { name: "Technique-video.mp4", webkitRelativePath: "Lot-A/Technique-video.mp4", wukongArchiveId: "archive-repeat" },
    [
      { name: "Fiche.pdf", webkitRelativePath: "Lot-A/Fiche.pdf", wukongArchiveId: "archive-repeat" },
      { name: "Fiche.pdf", webkitRelativePath: "Lot-B/Fiche.pdf", wukongArchiveId: "archive-repeat" }
    ]
  );
  assert.equal(repeatedGenericName.file?.webkitRelativePath, "Lot-A/Fiche.pdf", "Un nom de PDF répété dans un autre sous-dossier ne doit pas rendre l’association locale ambiguë");
  assert.equal(repeatedGenericName.needsConfirmation, true, "Une fiche commune trouvée par dossier doit rester à confirmer");
  const sharedFolder = match(
    { name: "Tao-video.mp4", webkitRelativePath: "Lot/Tao-video.mp4" },
    [{ name: "Fiche-generale.pdf", webkitRelativePath: "Lot/Fiche-generale.pdf" }]
  );
  assert.equal(sharedFolder.method, "document unique du même dossier", "La fiche commune du dossier n'est pas reconnue");
  assert.equal(sharedFolder.needsConfirmation, true, "La fiche commune doit demander confirmation");
  const sharedFolderSecondVideo = match(
    { name: "Tao-deuxieme-video.mp4", webkitRelativePath: "Lot/Tao-deuxieme-video.mp4" },
    [{ name: "Fiche-generale.pdf", webkitRelativePath: "Lot/Fiche-generale.pdf" }]
  );
  assert.equal(sharedFolderSecondVideo.file?.name, "Fiche-generale.pdf", "Une fiche commune doit pouvoir être associée à plusieurs vidéos du même dossier");
  assert.equal(sharedFolderSecondVideo.needsConfirmation, true, "Chaque association d'une fiche commune doit rester à confirmer");
  const isolatedFolder = match(
    { name: "Tao-video.mp4", webkitRelativePath: "Lot/Tao-video.mp4" },
    [{ name: "Fiche-generale.pdf", webkitRelativePath: "Autre-lot/Fiche-generale.pdf" }]
  );
  assert.equal(isolatedFolder.file, null, "Une fiche d'un autre dossier ne doit pas être rattachée par simple proximité de dossier");
  const ambiguous = match(
    { name: "Projection-sacrifice-video.mp4", webkitRelativePath: "Lot/Projection-sacrifice-video.mp4" },
    [
      { name: "Projection-sacrifice-fiche-A.pdf", webkitRelativePath: "Docs/A.pdf" },
      { name: "Projection-sacrifice-fiche-B.pdf", webkitRelativePath: "Docs/B.pdf" }
    ]
  );
  assert.equal(ambiguous.ambiguous, true, "Deux fiches de score équivalent doivent rester ambiguës");
  const folderDisambiguated = match(
    { name: "Projection-sacrifice-video.mp4", webkitRelativePath: "Lot/Projection-sacrifice-video.mp4" },
    [
      { name: "Fiche-generale.pdf", webkitRelativePath: "Lot/Fiche-generale.pdf" },
      { name: "Projection-sacrifice-fiche.pdf", webkitRelativePath: "Lot/Projection-sacrifice-fiche.pdf" },
      { name: "Autre-technique-fiche.pdf", webkitRelativePath: "Lot/Autre-technique-fiche.pdf" }
    ]
  );
  assert.equal(folderDisambiguated.file?.name, "Projection-sacrifice-fiche.pdf", "Plusieurs PDF dans un même dossier doivent être départagés par les noms");
  assert.equal(folderDisambiguated.needsConfirmation, true, "Une association départagée par nom doit rester à confirmer");
  const numberedMatch = match(
    { name: "07-saisir-video.mp4", webkitRelativePath: "Lot/07-saisir-video.mp4", wukongArchiveId: "archive-number" },
    [{ name: "fiche-07-saisir-application-technique.pdf", webkitRelativePath: "Lot/Docs/fiche-07-saisir-application-technique.pdf", wukongArchiveId: "archive-number" }]
  );
  assert.equal(numberedMatch.file?.name, "fiche-07-saisir-application-technique.pdf", "Un identifiant commun doit aider à retrouver une fiche dont le nom est plus détaillé");
  assert.match(numberedMatch.method, /identifiant commun/, "La raison du rapprochement par identifiant doit être explicitée");
  assert.equal(numberedMatch.needsConfirmation, true, "Un rapprochement aidé par identifiant doit rester soumis à confirmation");
  const unrelatedNumber = match(
    { name: "07-saisir-video.mp4", webkitRelativePath: "Lot/07-saisir-video.mp4", wukongArchiveId: "archive-number" },
    [{ name: "fiche-08-saisir-application-technique.pdf", webkitRelativePath: "Lot/Docs/fiche-08-saisir-application-technique.pdf", wukongArchiveId: "archive-number" }]
  );
  assert.equal(unrelatedNumber.file, null, "Un numéro différent ne doit pas créer une association par lui-même");
  assert.match(folderDisambiguated.method, /même dossier/, "La raison du rapprochement doit être explicite");
  const archiveScoped = match(
    { name: "Tao-video.mp4", webkitRelativePath: "Lot/Tao-video.mp4", wukongArchiveId: "archive-A" },
    [
      { name: "Tao-fiche.pdf", webkitRelativePath: "Lot/Tao-fiche.pdf", wukongArchiveId: "archive-B" }
    ]
  );
  assert.equal(archiveScoped.file, null, "Une fiche d'un autre ZIP ne doit jamais être associée automatiquement par nom");
  const archivePreferred = match(
    { name: "Tao-video.mp4", webkitRelativePath: "Lot/Tao-video.mp4", wukongArchiveId: "archive-A" },
    [
      { name: "Tao-fiche.pdf", webkitRelativePath: "Lot/Tao-fiche.pdf", wukongArchiveId: "archive-B" },
      { name: "Tao-fiche.pdf", webkitRelativePath: "Lot/Tao-fiche.pdf", wukongArchiveId: "archive-A" }
    ]
  );
  assert.equal(archivePreferred.file?.wukongArchiveId, "archive-A", "Le PDF du même ZIP doit être privilégié malgré un homonyme dans un autre ZIP");
  const sameArchiveNameDifferentIds = match(
    { name: "Tao-video.mp4", webkitRelativePath: "Lot/Tao-video.mp4", wukongArchiveName: "collection.zip", wukongArchiveId: "archive-unique-1" },
    [
      { name: "Tao-fiche.pdf", webkitRelativePath: "Lot/Tao-fiche.pdf", wukongArchiveName: "collection.zip", wukongArchiveId: "archive-unique-2" },
      { name: "Tao-fiche.pdf", webkitRelativePath: "Lot/Tao-fiche.pdf", wukongArchiveName: "collection.zip", wukongArchiveId: "archive-unique-1" }
    ]
  );
  assert.equal(sameArchiveNameDifferentIds.file?.wukongArchiveId, "archive-unique-1", "Deux ZIP portant le même nom doivent rester isolés par leur identifiant unique");
  const sharedPdfFirst = match(
    { name: "Tao-video-1.mp4", webkitRelativePath: "Lot/Tao-video-1.mp4", wukongArchiveId: "archive-shared" },
    [{ name: "Fiche-commune.pdf", webkitRelativePath: "Lot/Fiche-commune.pdf", wukongArchiveId: "archive-shared" }]
  );
  const sharedPdfSecond = match(
    { name: "Tao-video-2.mp4", webkitRelativePath: "Lot/Tao-video-2.mp4", wukongArchiveId: "archive-shared" },
    [{ name: "Fiche-commune.pdf", webkitRelativePath: "Lot/Fiche-commune.pdf", wukongArchiveId: "archive-shared" }]
  );
  assert.equal(sharedPdfFirst.file?.name, "Fiche-commune.pdf", "Un PDF commun doit pouvoir être proposé à la première vidéo");
  assert.equal(sharedPdfSecond.file?.name, "Fiche-commune.pdf", "Le même PDF commun doit pouvoir être proposé à une seconde vidéo du même ZIP");
  assert.equal(sharedPdfFirst.needsConfirmation, true, "Le partage du PDF commun doit rester soumis à confirmation");
  assert.equal(sharedPdfSecond.needsConfirmation, true, "Chaque partage du PDF commun doit être confirmé séparément");
  const zipMustNotMatchLooseFile = match(
    { name: "Tao-video.mp4", webkitRelativePath: "collection.zip/Lot/Tao-video.mp4", wukongArchiveId: "archive-A" },
    [{ name: "Tao-fiche.pdf", webkitRelativePath: "Lot/Tao-fiche.pdf" }]
  );
  assert.equal(zipMustNotMatchLooseFile.file, null, "Un fichier isolé hors ZIP ne doit pas être associé automatiquement à un fichier d'archive");

});
check("Import ZIP massif sécurisé", () => {
  assert.match(html, /id="batchZipFiles"/, "Sélecteur de fichiers ZIP absent");
  assert.match(html, /id="batchGlobalCategory"/, "Catégorie globale ZIP absente");
  assert.ok(html.includes("@zip.js/zip.js@2.29.0/index-native.min.js"), "Dépendance ZIP.js versionnée absente");
  assert.ok(sw.includes("@zip.js/zip.js@2.29.0/index-native.min.js"), "ZIP.js absent du cache hors connexion");
  assert.doesNotMatch(html+sw, /jszip/i, "Ancienne dépendance JSZip encore présente");
  assert.ok(app.includes("async function expandZipArchives(selectedFiles,globalCategory)"), "Lecture ZIP locale absente");
  assert.ok(app.includes("const archive=archives[a],archiveId=crypto.randomUUID()"), "Identité unique par archive ZIP absente");
  assert.ok(app.includes("wukongArchiveId:archiveId"), "Identité de l'archive absente des métadonnées des fichiers");
  assert.ok(app.includes("files.filter(file=>file.wukongArchiveId===video.wukongArchiveId)"), "Filtrage des candidats par archive absent");

  assert.ok(app.includes("const unique=sourceSet.files;")||app.includes("const unique=sourceSet.files,sourceIds="), "Les fichiers ZIP distincts doivent rester distincts même si nom, chemin, taille et date coïncident");
  assert.doesNotMatch(app, /new Map\(sourceSet\.files\.map\(file=>\[\(file\.webkitRelativePath\|\|file\.name\)\+"\|"\+file\.size\+"\|"\+file\.lastModified/, "Déduplication risquée de sources ZIP sur des métadonnées non uniques");
  assert.ok(app.includes("new zipApi.ZipReader(new zipApi.BlobReader(archive)"), "Lecture ZIP par accès aléatoire BlobReader absente");
  assert.ok(app.includes("reader.getEntriesGenerator({filenameValidation:\"strict\"})"), "Lecture bornée des entrées ZIP absente");
  assert.ok(app.includes("await entry.getData(sink)"), "Extraction par flux d’une entrée ZIP absente");
  assert.ok(app.includes("total>maxSize"), "Limite de taille réelle pendant la décompression absente");
  assert.ok(/CHUNK_STORE = "importChunks"/.test(app), "Magasin IndexedDB des morceaux absent");
  assert.ok(app.includes("indexedDB.open(DB_NAME,4)"), "Migration IndexedDB vers le stockage par morceaux absente");
  assert.ok(app.includes("async function persistBlobInChunks"), "Stockage progressif des fichiers locaux absent");
  assert.ok(app.includes("async function storeZipEntryInChunks"), "Stockage direct du flux ZIP en morceaux absent");
  assert.ok(app.includes("async function loadChunkedFile"), "Reconstitution à la demande des fichiers absente");
  assert.ok(app.includes("state:\"preparing\""), "Marqueur des préparations interrompues absent");
  assert.ok(app.includes('q.state==="staged"')&&app.includes("async function commitPreparedBatch(items,previous)"), "Nettoyage des lots incomplets et validation atomique au redémarrage absents");
  assert.ok(app.includes("let total=0,index=0,carry=new Uint8Array(0)"), "Gestion de morceaux bornés en mémoire absente");
  assert.ok(app.includes("const MAX_ENTRIES=5000"), "Limite étendue du nombre d’entrées ZIP absente");
  assert.ok(app.includes("const MAX_TOTAL=(isAndroid?8:20)"), "Limite étendue de taille décompressée absente");
  assert.ok(!app.includes("MAX_ARCHIVE_INPUT"), "Aucune limite arbitraire sur le poids compressé des ZIP ne doit bloquer l’import");
  assert.ok(app.includes("MAX_SINGLE=(isAndroid?2:4)*1024*1024*1024"), "Limite étendue par fichier extrait absente");
  assert.ok(app.includes("MAX_RATIO=1500"), "Protection contre les taux de compression anormaux absente");
  assert.ok(app.includes("if(entry.encrypted)"), "Refus des ZIP chiffrés absent");
  assert.ok(app.includes("if(entry.symlink)"), "Refus des liens symboliques ZIP absent");
  assert.ok(app.includes('part===".."||part==="."'), "Protection contre les chemins ZIP dangereux absente");
  assert.ok(app.includes('wukongGlobalCategory:globalCategory||""'), "Catégorie globale non transmise aux fichiers extraits absente");
  assert.ok(app.includes("store:async(jobId,role)=>"), "Stockage différé des fichiers ZIP absent");
  assert.match(app, /function matchingFile\(video,files\)/, "Association des fiches et vidéos absente");
  assert.match(app, /document unique du même dossier/, "Association d'une fiche commune à plusieurs vidéos absente");
  assert.match(app, /data-confirm-pdf/, "Confirmation manuelle des associations incertaines absente");
  assert.match(app, /Confirme d’abord manuellement l’association/, "Contrôle de confirmation avant import absent");
  assert.match(app, /if\(!oldQueueReplaced\)[\s\S]*ancienne file a été conservée/, "Conservation de l'ancienne file en cas d'échec absente");
});
check("Récupération des erreurs de démarrage", () => {
  assert.match(app, /function showStartupError\(error\)/, "Gestionnaire d'erreur de démarrage absent");
  assert.match(app, /showStartupError\(err\)/, "Erreur init non présentée à l'utilisateur");
  assert.match(html, /id="startupError"/, "Panneau d'erreur de démarrage absent");
  assert.match(html, /onclick="location.reload\(\)"/, "Action de reprise absente");
});
check("Diagnostic de stockage non destructif", () => {
  assert.match(app, /async function renderStorage\(\)[\s\S]*navigator\.storage\?\.estimate/, "Estimation du stockage absente");
  assert.match(app, /navigator\.storage\?\.persisted/, "État de conservation persistante absent");
  assert.match(app, /function describeImportStorageError\(error\)/, "Diagnostic spécifique des erreurs de quota absent");
  const importStart = app.indexOf("async function importBatch()");
  const importEnd = app.indexOf("\nfunction analyzePastedText(", importStart);
  assert.ok(importStart >= 0 && importEnd > importStart, "Impossible de délimiter précisément importBatch() pour les contrôles de reprise");
  const importCatch = app.slice(importStart, importEnd);
  assert.match(importCatch, /errorMessage=describeImportStorageError\(e\)/, "Les erreurs de quota lors de l’enregistrement final doivent être expliquées dans la file");
  assert.match(importCatch, /La fiche reste dans la file et tu peux réessayer/, "Un échec de sauvegarde doit indiquer que l’élément reste récupérable");
  assert.match(importCatch, /q\.video\?\.name\|\|"vidéo sans nom"/, "Un média vidéo absent ne doit pas interrompre la boucle avant le traitement isolé de l’élément");
  assert.match(app, /function renderBatchPreview\(\)[\s\S]*if\(!q\.video\)\{return/, "La prévisualisation doit tolérer une référence vidéo absente et permettre de retirer l’élément incomplet");
  assert.match(app, /const reserve=Math\.min\(free\*0\.15,Math\.max\(32\*1024\*1024,\(estimate\.quota\|\|0\)\*0\.03\)\)/, "Réserve de sécurité du quota absente");
  assert.match(app, /const overlapFactor=isAndroid\?1\.25:1\.15/, "Marge pour le chevauchement stockage temporaire/final absente");
  assert.match(app, /unknownLimit=isAndroid\?250:500/, "Seuil prudent lorsque le quota est inconnu absent");
  assert.match(app, /QuotaExceededError/, "Gestion explicite du dépassement de quota absente");
  assert.match(app, /ancienne file a été conservée/, "Le message d'erreur doit garantir la conservation de l'ancienne file");
  assert.match(app, /missingMedia/, "Détection des médias manquants absente");
  assert.match(html, /id="storageHealth"/, "Zone de diagnostic absente");
  assert.match(html, /id="refreshStorageBtn"/, "Bouton d'actualisation absent");
});
check("Navigation vers des vues existantes", () => {
  const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
  const views = [...html.matchAll(/data-view=["']([^"']+)["']/g)].map((match) => match[1]);
  const missing = [...new Set(views.filter((view) => !ids.has(view + "View")))];
  assert.deepEqual(missing, [], "Vues de navigation absentes : " + missing.join(", "));
  assert.match(app, /function go\(view\)\{const target=\$\("#"\+view\+"View"\);if\(!target\)/, "Navigation sans garde-fou contre une vue inconnue");
});
check("Boutons des formulaires explicitement typés", () => {
  const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((match) => match[0]);
  for (const form of forms) {
    const buttons = [...form.matchAll(/<button\b([^>]*)>/gi)].map((match) => match[1]);
    const missing = buttons.filter((attrs) => !/\btype\s*=/.test(attrs));
    assert.equal(missing.length, 0, "Bouton sans type dans un formulaire");
  }
});

check("Dépendances PDF.js préchargées pour le mode hors connexion", () => {
  const scriptUrl = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
  const workerUrl = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  assert.ok(html.includes(scriptUrl), "Script PDF.js absent ou version différente");
  assert.ok(app.includes(workerUrl), "Worker PDF.js absent ou version différente");
  assert.match(sw, /const OPTIONAL_ASSETS=\[/, "Liste des dépendances PDF.js absente du cache PWA");
  assert.ok(sw.includes(scriptUrl) && sw.includes(workerUrl), "Les deux dépendances PDF.js doivent être préchargées");
  assert.match(sw, /Promise\.allSettled\(OPTIONAL_ASSETS\.map\(asset=>cache\.add\(asset\)\)\)/, "L'échec du préchargement PDF ne doit pas bloquer l'installation");
  assert.match(sw, /if\(OPTIONAL_ASSETS\.includes\(url\.href\)\)/, "Cache réseau des dépendances PDF.js absent");
});

await checkAsync("Indexation multi-ZIP et fermeture des lecteurs après erreur", async () => {
  const start = app.indexOf("function batchZipMime(");
  const end = app.indexOf("function describeImportStorageError(", start);
  assert.ok(start >= 0 && end > start, "Fonctions d'indexation ZIP introuvables");
  let closeCount = 0;
  let idCount = 0;
  class FakeBlobReader { constructor(blob) { this.blob = blob; } }
  class FakeZipReader {
    constructor(blobReader) { this.archive = blobReader.blob; this.warnings = []; }
    async *getEntriesGenerator() { for (const entry of this.archive.entries) yield entry; }
    async close() { closeCount++; }
  }
  const context = {
    window: { WukongZip: { ZipReader: FakeZipReader, BlobReader: FakeBlobReader } },
    navigator: { userAgent: "Android" },
    WritableStream,
    crypto: { randomUUID: () => "archive-test-" + (++idCount) },
    document: { querySelector: () => ({ textContent: "" }) },
    $: () => ({ textContent: "" }),
    console,
    Error,
    Number,
    String,
    Math,
    Set
  };
  vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.expandZipArchives = expandZipArchives;", context);
  const makeEntry = (filename, overrides = {}) => ({
    filename, directory: false, encrypted: false, symlink: false,
    uncompressedSize: 128, compressedSize: 128, ...overrides
  });
  const firstArchive = { name: "collection.zip", type: "application/zip", size: 256, lastModified: 1, entries: [makeEntry("Lot/Tao-video.mp4")] };
  const secondArchive = { name: "collection.zip", type: "application/zip", size: 256, lastModified: 1, entries: [makeEntry("Lot/Tao-video.mp4")] };
  const prepared = await context.expandZipArchives([firstArchive, secondArchive], "Taos");
  assert.equal(prepared.files.length, 2, "Deux archives homonymes contenant le même chemin doivent produire deux sources distinctes");
  assert.notEqual(prepared.files[0].wukongArchiveId, prepared.files[1].wukongArchiveId, "Chaque archive doit recevoir un identifiant indépendant");
  assert.equal(prepared.files[0].wukongArchiveName, prepared.files[1].wukongArchiveName, "Le scénario doit bien couvrir deux ZIP portant le même nom");
  assert.equal(prepared.files[0].wukongGlobalCategory, "Taos", "La catégorie globale doit être propagée aux fichiers extraits");
  await prepared.close();
  assert.equal(closeCount, 2, "Tous les lecteurs doivent être fermés après une indexation réussie");
  closeCount = 0;
  const encryptedArchive = { name: "locked.zip", type: "application/zip", size: 128, entries: [makeEntry("secret.pdf", { encrypted: true })] };
  await assert.rejects(() => context.expandZipArchives([encryptedArchive], "Taos"), /mot de passe non prise en charge/, "Une archive chiffrée doit être refusée");
  assert.equal(closeCount, 1, "Le lecteur doit aussi être fermé quand l'indexation échoue");
  closeCount = 0;
  const unsafeArchive = { name: "unsafe.zip", type: "application/zip", size: 128, entries: [makeEntry("../escape.pdf")] };
  await assert.rejects(() => context.expandZipArchives([unsafeArchive], "Taos"), /Chemin de fichier dangereux/, "Les chemins sortant du dossier de l'archive doivent être refusés");
  assert.equal(closeCount, 1, "Le lecteur doit être fermé après le refus d'un chemin dangereux");
  closeCount = 0;
  const symlinkArchive = { name: "symlink.zip", type: "application/zip", size: 128, entries: [makeEntry("Lot/link.pdf", { symlink: true })] };
  await assert.rejects(() => context.expandZipArchives([symlinkArchive], "Taos"), /Lien symbolique refusé/, "Les liens symboliques doivent être refusés");
  assert.equal(closeCount, 1, "Le lecteur doit être fermé après le refus d'un lien symbolique");
  closeCount = 0;
  const junkArchive = {
    name: "clean.zip", type: "application/zip", size: 256,
    entries: [
      makeEntry("__MACOSX/._metadata.pdf"),
      makeEntry("Lot/._hidden.pdf"),
      makeEntry("Lot/readme.exe"),
      makeEntry("Lot/visible.pdf")
    ]
  };
  const clean = await context.expandZipArchives([junkArchive], "Taos");
  assert.equal(clean.files.length, 1, "Les métadonnées macOS et extensions non prises en charge doivent être ignorées");
  assert.equal(clean.files[0].name, "visible.pdf", "Seul le PDF exploitable doit être conservé");
  await clean.close();
  assert.equal(closeCount, 1, "Le lecteur du ZIP nettoyé doit être fermé");
  closeCount = 0;
  const largeArchive = { name: "large.zip", type: "application/zip", size: 700 * 1024 * 1024, entries: [makeEntry("Lot/large.mp4", { uncompressedSize: 700 * 1024 * 1024, compressedSize: 700 * 1024 * 1024 })] };
  const largePrepared = await context.expandZipArchives([largeArchive], "Taos");
  assert.equal(largePrepared.files.length, 1, "Un ZIP de 700 Mio doit être accepté sur Android si son contenu respecte les limites décompressées");
  await largePrepared.close();
  assert.equal(closeCount, 1, "Le lecteur du grand ZIP doit être fermé après indexation");
  closeCount = 0;
  const oversizedArchive = { name: "oversized.zip", type: "application/zip", size: 128, entries: [makeEntry("Lot/huge.mp4", { uncompressedSize: 2 * 1024 * 1024 * 1024 + 1, compressedSize: 2 * 1024 * 1024 * 1024 })] };
  await assert.rejects(() => context.expandZipArchives([oversizedArchive], "Taos"), /Fichier extrait trop volumineux/, "Un fichier dépassant 2 Gio sur Android doit être refusé avant extraction");
  assert.equal(closeCount, 1, "Le lecteur doit être fermé après le refus d'un fichier trop volumineux");
  closeCount = 0;
  const ratioArchive = { name: "ratio.zip", type: "application/zip", size: 128, entries: [makeEntry("Lot/ratio.mp4", { uncompressedSize: 2000, compressedSize: 1 })] };
  await assert.rejects(() => context.expandZipArchives([ratioArchive], "Taos"), /Taux de compression anormalement élevé/, "Un taux de compression supérieur à la limite doit être refusé");
  assert.equal(closeCount, 1, "Le lecteur doit être fermé après le refus d'un taux de compression anormal");
  closeCount = 0;
  const tooManyEntries = { name: "many.zip", type: "application/zip", size: 128, entries: Array.from({ length: 5001 }, (_, index) => makeEntry("Lot/video-" + index + ".mp4")) };
  await assert.rejects(() => context.expandZipArchives([tooManyEntries], "Taos"), /limite : 5000/, "Une archive dépassant 5 000 entrées doit être refusée");
  assert.equal(closeCount, 1, "Le lecteur doit être fermé après le dépassement du nombre d'entrées");
  closeCount = 0;
  const totalTooLarge = { name: "total-too-large.zip", type: "application/zip", size: 128, entries: Array.from({ length: 9 }, (_, index) => makeEntry("Lot/large-" + index + ".mp4", { uncompressedSize: 1024 * 1024 * 1024, compressedSize: 1024 * 1024 * 1024 })) };
  await assert.rejects(() => context.expandZipArchives([totalTooLarge], "Taos"), /Taille totale décompressée supérieure/, "La taille totale décompressée Android supérieure à 8 Gio doit être refusée");
  assert.equal(closeCount, 1, "Le lecteur doit être fermé après le dépassement de la taille totale");
});

await checkAsync("Écriture ZIP en morceaux : intégrité et conservation après erreur", async () => {
  const start = app.indexOf("async function storeZipEntryInChunks(");
  const end = app.indexOf("\nconst $=", start);
  assert.ok(start >= 0 && end > start, "Fonction de stockage ZIP par morceaux introuvable");
  const chunks = [];
  const cleanup = [];
  let failOnIndex = -1;
  const context = {
    WritableStream,
    Uint8Array,
    Blob,
    Number,
    Error,
    verifyChunkedFilePersistence: async () => ({ ok: true }),
    recordStagedImportMeta: async () => true,
    saveImportChunk: async (jobId, role, index, blob) => {
      if (index === failOnIndex) throw new Error("simulated IndexedDB write failure");
      chunks.push({ jobId, role, index, blob });
    },
    deleteImportChunks: async (jobId, role) => {
      cleanup.push({ jobId, role });
      for (let i = chunks.length - 1; i >= 0; i--) {
        if (chunks[i].jobId === jobId && chunks[i].role === role) chunks.splice(i, 1);
      }
    }
  };
  vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.storeZipEntryInChunks = storeZipEntryInChunks;", context);
  const payload = new Uint8Array(1024 * 1024 + 777);
  for (let i = 0; i < payload.length; i++) payload[i] = i % 251;
  const makeEntry = async (data) => ({
    getData: async (sink) => {
      const writer = sink.getWriter();
      await writer.write(data.subarray(0, 333333));
      await writer.write(data.subarray(333333, 900000));
      await writer.write(data.subarray(900000));
      await writer.close();
    }
  });
  const meta = { name: "large-video.mp4", type: "video/mp4", size: payload.length, webkitRelativePath: "Lot/large-video.mp4" };
  const stored = await context.storeZipEntryInChunks(await makeEntry(payload), meta, "job-ok", "video", 2 * 1024 * 1024);
  assert.equal(stored.chunked, true, "Le média extrait doit être référencé comme stockage segmenté");
  assert.equal(chunks.length, 2, "Un fichier de 1 Mio + 777 octets doit produire exactement deux morceaux");
  assert.ok(chunks.every(chunk => chunk.blob.size <= 1024 * 1024), "Aucun morceau ne doit dépasser 1 Mio");
  const ordered = chunks.sort((a, b) => a.index - b.index);
  const rebuilt = new Uint8Array(await new Blob(ordered.map(chunk => chunk.blob)).arrayBuffer());
  assert.equal(rebuilt.length, payload.length, "La taille reconstituée doit être exacte");
  assert.ok(rebuilt.every((value, index) => value === payload[index]), "Les octets doivent être conservés à l'identique");
  chunks.length = 0;
  await assert.rejects(
    async () => context.storeZipEntryInChunks(await makeEntry(payload.subarray(0, 100)), { ...meta, size: payload.length }, "job-short", "video", 2 * 1024 * 1024),
    /Extraction incomplète ou taille incorrecte/,
    "Une extraction tronquée doit être rejetée"
  );
  assert.ok(chunks.some(item => item.jobId === "job-short" && item.role === "video"), "Les morceaux tronqués doivent être conservés pour diagnostic");
  assert.equal(cleanup.length, 0, "Aucun morceau ne doit être supprimé après extraction tronquée");
  chunks.length = 0;
  failOnIndex = 1;
  await assert.rejects(
    async () => context.storeZipEntryInChunks(await makeEntry(payload), meta, "job-write-fail", "video", 2 * 1024 * 1024),
    /simulated IndexedDB write failure/,
    "Une erreur d'écriture IndexedDB doit interrompre l'extraction"
  );
  assert.ok(chunks.some(item => item.jobId === "job-write-fail" && item.role === "video"), "Les morceaux partiellement écrits doivent être conservés après erreur");
  assert.equal(cleanup.length, 0, "Aucun morceau ne doit être supprimé après erreur IndexedDB");
});

await checkAsync("Reprise au redémarrage : travaux interrompus, importés et file prête", async () => {
  const start = app.indexOf("async function restoreBatchQueue()");
  const end = app.indexOf("\nasync function clearBatchQueue()", start);
  assert.ok(start >= 0 && end > start, "Fonction de restauration de la file introuvable");
  const jobs = [
    { id: "preparing", state: "preparing", createdAt: 1 },
    { id: "staged", state: "staged", createdAt: 2 },
    { id: "retired", state: "retired", createdAt: 3 },
    { id: "ready", state: "ready", createdAt: 4, video: { name: "ready.mp4" } },
    { id: "imported", state: "ready", imported: true, batchId:"batch", importResultStatus:"saved", importResultLabel:"Nouvelle fiche enregistrée", createdAt: 5, video: { name: "done.mp4", chunked: true } }
  ];
  const calls = [];
  const context = {
    console,
    batchQueue: [],
    allJobs: async () => jobs.map(job => ({ ...job })),
    saveJob: async job => { calls.push("save:"+job.id+":"+job.state);const i=jobs.findIndex(x=>x.id===job.id);if(i>=0)jobs[i]={...job}; },
    deleteJob: async id => { calls.push("job:"+id);const i=jobs.findIndex(x=>x.id===id);if(i>=0)jobs.splice(i,1); },
    cleanupImportedQueueChunks: async q => { calls.push("imported-cleanup:"+q.id);return true; },
    loadLastBatchImportReport: () => ({batchId:"other-batch",results:[],manifest:[]}),
    loadBatchImportHistory: () => [{batchId:"batch",results:[],manifest:[]}],
    findBatchImportReport: (id,reports) => reports.find(report=>report&&String(report.batchId)===String(id))||null,
    persistBatchImportReport: report => { calls.push("report:"+report.results.length); return true; },
    renderBatchImportReport: () => {},
    restoreFile: file => ({ ...file, restored: true }),
    renderBatchPreview: async () => { calls.push("render"); },
    $: selector => ({ textContent: "", hidden: true }),
  };
  vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.restoreBatchQueue = restoreBatchQueue; globalThis.getBatchQueue = () => batchQueue;", context);
  await context.restoreBatchQueue();
  const restored = context.getBatchQueue();
  assert.equal(restored.map(q => q.id).join(","), "preparing,staged,ready", "Les éléments interrompus et prêts doivent réapparaître dans la file");
  assert.equal(restored[0].state,"interrupted","L’extraction interrompue doit être identifiée");
  assert.equal(restored[1].state,"interrupted","La préparation interrompue doit être identifiée");
  assert.equal(restored[2].video.restored, true, "Les métadonnées des fichiers prêts doivent être réhydratées");
  assert.ok(calls.includes("save:preparing:interrupted")&&calls.includes("save:staged:interrupted"),"Les états interrompus doivent être persistés");
  assert.ok(calls.includes("report:1"),"Le résultat doit être reconstitué avant le nettoyage");
  assert.ok(calls.includes("imported-cleanup:imported")&&calls.includes("job:imported"),"Seul un travail déjà importé peut être nettoyé automatiquement après commit");
  assert.ok(jobs.some(q=>q.id==="retired"),"Un ancien lot retiré ne doit pas être supprimé silencieusement par la reprise");
});

await checkAsync("Validation atomique du remplacement de file : commit ou abandon complet", async () => {
  const start = app.indexOf("async function commitPreparedBatch(");
  const end = app.indexOf("\nasync function cleanupRetiredImportJobs(", start);
  assert.ok(start >= 0 && end > start, "Fonction de validation atomique du lot introuvable");
  const execute = async shouldAbort => {
    const writes = [];
    const context = {
      Promise,
      Error,
      JOB_STORE: "importJobs",
      db: {
        transaction: (storeName, mode) => {
          assert.equal(storeName, "importJobs", "La transaction doit cibler le magasin des travaux");
          assert.equal(mode, "readwrite", "La validation doit être transactionnelle en écriture");
          const tx = {
            error: new Error("simulated transaction abort"),
            objectStore: () => ({ put: value => writes.push({ ...value }) }),
            oncomplete: null,
            onerror: null,
            onabort: null
          };
          queueMicrotask(() => {
            if (shouldAbort) tx.onabort?.();
            else tx.oncomplete?.();
          });
          return tx;
        }
      },
      queueMicrotask
    };
    vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.commitPreparedBatch = commitPreparedBatch;", context);
    return { context, writes };
  };
  const successful = await execute(false);
  const incoming = [{ id: "new-1", state: "staged" }, { id: "new-2", state: "staged" }];
  const previous = [{ id: "old-1", state: "ready" }];
  await successful.context.commitPreparedBatch(incoming, previous);
  assert.equal(successful.writes.length, 3, "Le nouveau lot et l'ancienne file doivent être traités dans la même transaction");
  assert.equal(successful.writes.filter(item => item.state === "ready").length, 2, "Tous les nouveaux travaux doivent passer à ready au commit");
  assert.equal(successful.writes.filter(item => item.state === "retired").length, 1, "Les anciens travaux doivent être marqués retired au même commit");
  assert.equal(incoming.every(item => item.state === "ready"), true, "L'état mémoire ne doit être actualisé qu'après commit réussi");
  const failed = await execute(true);
  const pending = [{ id: "new-failed", state: "staged" }];
  await assert.rejects(() => failed.context.commitPreparedBatch(pending, [{ id: "old-keep", state: "ready" }]), /simulated transaction abort/, "Un abandon IndexedDB doit faire échouer le remplacement du lot");
  assert.equal(pending[0].state, "staged", "Un lot non validé ne doit pas être marqué prêt en mémoire");
});

await checkAsync("Nettoyage des morceaux importés : déduplication et poursuite après erreur", async () => {
  const start = app.indexOf("async function cleanupImportedQueueChunks(");
  const end = app.indexOf("\nasync function restoreBatchQueue()", start);
  assert.ok(start >= 0 && end > start, "Fonction de nettoyage des morceaux importés introuvable");
  const calls = [];
  const warnings = [];
  const context = {
    console: { warn: (...args) => warnings.push(args) },
    deleteImportChunks: async (jobId, role) => {
      calls.push(jobId + "|" + role);
      if (role === "video") throw new Error("simulated cleanup failure");
    }
  };
  vm.runInNewContext(app.slice(start, end) + String.fromCharCode(10) + "globalThis.cleanupImportedQueueChunks = cleanupImportedQueueChunks;", context);
  const video = { chunked: true, jobId: "job-1", role: "video" };
  const pdf = { chunked: true, jobId: "job-1", role: "pdf" };
  const descriptor = { chunked: true, jobId: "job-1", role: "descriptor" };
  const candidate = { chunked: true, jobId: "job-1", role: "pdf-candidate-0" };
  await context.cleanupImportedQueueChunks({
    video, pdf, descriptor,
    pdfs: [pdf],
    pdfCandidates: [{ meta: candidate }, { meta: candidate }]
  }, [candidate]);
  assert.equal(calls.length, 4, "Chaque rôle de morceaux doit être nettoyé une seule fois malgré les références répétées");
  assert.equal(new Set(calls).size, 4, "Aucun rôle ne doit être nettoyé deux fois");
  assert.ok(calls.includes("job-1|pdf") && calls.includes("job-1|descriptor") && calls.includes("job-1|pdf-candidate-0"), "Les PDF, descriptifs et candidats doivent tous être nettoyés");

checkAsync("Association manuelle : ne pas confondre deux médias homonymes de même taille", async () => {
  const start=app.indexOf("async function findNewMediaByContent(");
  const end=app.indexOf("\nasync function handleSubmit(",start);
  assert.ok(start>=0&&end>start,"Filtre des nouveaux médias par contenu introuvable");
  const context={mediaIdentity:m=>String(m.name)+"|"+Number(m.blob?.size||m.size||0)+"|"+String(m.type||""),blobsHaveSameContent:async(a,b)=>(await a.text())===(await b.text()),Blob};
  vm.runInNewContext(app.slice(start,end)+String.fromCharCode(10)+"globalThis.findNewMediaByContent=findNewMediaByContent;",context);
  const current={name:"fiche.pdf",type:"application/pdf",blob:new Blob(["AAAA"])};
  const sameNameDifferentBytes={name:"fiche.pdf",type:"application/pdf",blob:new Blob(["BBBB"])};
  const exactDuplicate={name:"autre-nom.pdf",type:"application/pdf",blob:new Blob(["AAAA"])};
  const result=await context.findNewMediaByContent({media:[current]},[sameNameDifferentBytes,exactDuplicate]);
  assert.equal(result.length,1,"Un média homonyme différent doit être conservé, un contenu identique doit être écarté");
  assert.equal(await result[0].blob.text(),"BBBB","Le fichier distinct de même nom et taille a été perdu");
  assert.match(app,/await findNewMediaByContent\(similar\.item,record\.media\)/,"L'association depuis le formulaire doit comparer les octets réels");
  assert.match(app,/await appendNewMediaByContent\(target,\[item\.media\]\)/,"La copie de médias entre fiches doit comparer les octets réels");
  assert.match(app,/await findNewMediaByContent\(target,\[m\]\)/,"La prévisualisation de fusion doit conserver les médias homonymes différents");
  assert.match(app,/const mediaAdded=await appendNewMediaByContent\(target,media\)/,"La fusion doit ajouter les médias après comparaison réelle de leur contenu");
  assert.match(app,/await blobsHaveSameContent\(previous\.blob,m\.blob\)/,"Le contrôle qualité interne ne doit pas confondre deux médias homonymes différents");
  assert.match(app,/await findNewMediaByContent\(target,\[media\]\)/,"La recherche de médias complémentaires doit comparer les octets réels");
});
  assert.match(app, /cleanupMetas:extraPdfMetas/, "Les métadonnées des PDF supplémentaires doivent être persistées atomiquement avec la fiche importée pour permettre le nettoyage après arrêt brutal");
  assert.match(app, /\.\.\.\(q\.cleanupMetas\|\|\[\]\)/, "La reprise doit retrouver les morceaux des PDF supplémentaires après redémarrage");
  assert.equal(warnings.length, 1, "Une erreur de nettoyage doit être journalisée sans interrompre les autres suppressions");
});

check("Échec d’import mémorisé pour reprise après redémarrage", () => {
  assert.match(app, /queueItem\.lastError=errorMessage/, "Le détail d’un échec doit être mémorisé sur le travail local");
  assert.match(app, /await saveJob\(queueItem\)/, "L’échec doit être persisté dans IndexedDB");
  assert.match(app, /q\.lastError\|\|q\.pdfError\|\|status/, "Le motif de l’échec doit réapparaître dans la prévisualisation restaurée");
  assert.match(app, /q\.lastError="";await commitImportedQueueItem/, "Une réussite doit effacer l’ancien message d’échec");
});

check("Prévisualisation ZIP lisible sur mobile", () => {
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.batch-preview\{[^}]*max-height:\s*65vh/, "La zone de prévisualisation doit être adaptée à la hauteur d'écran mobile");
  assert.match(css, /\.batch-card-top\{[^}]*flex-wrap:\s*wrap/, "Les actions des cartes doivent pouvoir passer sur plusieurs lignes");
  assert.match(css, /\.batch-edit-field input,\.batch-edit-field select,\.batch-edit-field textarea\{[^}]*min-height:\s*42px/, "Les champs tactiles doivent avoir une hauteur suffisante");
  assert.match(html, /id="batchProgress"[^>]*class="batch-progress"/, "La zone de progression doit rester présente dans l'interface");
  assert.match(html, /id="batchProgress"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/, "La progression de l’import doit être annoncée aux technologies d’assistance");
});


check("Imports simples et en masse séparés, configuration Gemini centralisée", () => {
  assert.match(html, /id="addView"/, "La vue d'import simple doit exister");
  assert.match(html, /id="bulkView"/, "La vue d'import en masse doit être distincte");
  assert.match(html, /data-view="bulk"/, "La navigation doit proposer l'import en masse");
  assert.match(html, /id="batchZipFiles"/, "Le sélecteur ZIP doit rester dans la vue en masse");
  assert.doesNotMatch(html, /id="geminiApiKey"/, "La clé API ne doit pas apparaître dans l'import en masse");
  assert.doesNotMatch(app, /#geminiApiKey/, "Le code de l'import ne doit plus manipuler le champ API");
  assert.match(html, /id="settingsGeminiKey"/, "La configuration API doit rester dans les paramètres généraux");
});
check("Analyse Gemini des ZIP : pause, reprise et progression persistée", () => {
  assert.match(html, /id="pauseBatchGeminiBtn"/, "Le bouton pause doit exister");
  assert.match(html, /id="resumeBatchGeminiBtn"/, "Le bouton reprise doit exister");
  assert.match(app, /function pauseBatchGeminiAnalysis\(\)/, "La demande de pause doit être gérée");
  assert.match(app, /q\.geminiAnalysisStatus='running'/, "L'état de l'analyse en cours doit être persisté");
  assert.match(app, /q\.geminiAnalysisStatus='done'/, "Les analyses terminées doivent être mémorisées");
  assert.match(app, /restored\.geminiAnalysisStatus==="running"\)restored\.geminiAnalysisStatus="pending"/, "Une analyse interrompue par fermeture doit redevenir reprenable");
  assert.match(app, /geminiAnalysisStatus!=='done'/, "La reprise doit ignorer les PDF déjà analysés");
});
check("Correction et détection des doublons avant validation", () => {
  assert.match(html, /id="scanBatchDuplicatesBtn"/, "L'action de vérification des doublons doit exister");
  assert.match(app, /async function scanBatchDuplicates\(\)/, "Le contrôle des doublons doit être implémenté");
  assert.match(app, /chosen\.some\(q=>!q\.duplicateReviewed\)/, "L'intégration doit être bloquée tant que les doublons ne sont pas contrôlés");
  assert.match(app, /updateBatchReviewOnEdit\(q\)/, "Modifier un champ doit invalider le précédent contrôle des doublons");
  assert.match(app, /q\.parsed\[key\]=el\.value;updateBatchReviewOnEdit\(q\);row\.dataset\.batchNoTitle/, "Tous les champs corrigés doivent invalider le contrôle avant sauvegarde");
  assert.match(app, /titre identique dans le lot/, "Les titres dupliqués à l'intérieur du même lot doivent être signalés");
  assert.match(app, /async function findExistingVideoByIdentity\(items,file\)\{if\(!file\|\|!Number\(file\.size\)\)/, "La détection vidéo ne doit pas dépendre du nom de fichier");
  assert.doesNotMatch(app.slice(app.indexOf("function findSimilarTechnique"),app.indexOf("async function appendNewMediaByContent")), /sameMedia|mediaIdentity\(/, "Une identité fondée sur le seul nom et la taille ne doit pas signaler un faux doublon vidéo");
  assert.match(app, /candidate=\{\.\.\.q\.parsed,id:'review-'/, "Le contrôle de similarité doit exploiter les descriptions et étapes corrigées");
});
check("Difficulté non déduite automatiquement à l'import", () => {
  assert.doesNotMatch(app, /field\("Difficulté","difficulty"/, "Le champ difficulté ne doit pas être demandé dans la prévisualisation d'import");
  assert.match(app, /difficulty:"À déterminer"/, "Les fiches issues de l'import doivent conserver la difficulté à déterminer");
  assert.doesNotMatch(app.match(/const PDF_MARTIAL_PROMPT=[^\n]+/)?.[0]||"", /category, difficulty, description/, "Gemini ne doit pas recevoir la difficulté comme champ à renseigner");
  assert.doesNotMatch(app, /autoEnrichImportedTechnique\(item/, "L'import ne doit pas lancer une analyse automatique après intégration");
});
check("Aperçus photo/vidéo différés et libérés à la fermeture de vue", () => {
  assert.match(app, /data-card-video/, "Les cartes doivent pouvoir afficher une vidéo");
  assert.match(app, /IntersectionObserver/, "Les vidéos doivent être chargées seulement lorsqu'elles approchent de l'écran");
  assert.match(app, /viewObservers\.set\(currentView,observer\)/, "Les observateurs doivent être suivis par vue");
  assert.match(app, /observer\.disconnect\(\)/, "Les observateurs doivent être libérés au changement de vue");
  assert.match(app, /if\(activeCardPreview&&activeCardPreview!==video\)activeCardPreview\.pause\(\)/, "Une seule vidéo d'aperçu doit pouvoir être lue à la fois");
  assert.match(app, /if\(activeCardPreview\)\{activeCardPreview\.pause\(\);activeCardPreview=null;\}/, "La vidéo active doit être arrêtée lors du changement de vue");
  assert.match(css, /\.tech-thumb-video/, "Le style de l'aperçu vidéo doit exister");
});

check("Interruption de préparation : conservation des éléments non terminés", () => {
  assert.match(app, /const interrupted=jobs\.filter\(q=>q\.state==="preparing"\|\|q\.state==="staged"\);for\(const q of interrupted\)\{const staging=q\.activationState==="staging";q\.state="interrupted"/, "Les éléments interrompus doivent être conservés et marqués, jamais supprimés automatiquement");
  assert.doesNotMatch(app.slice(app.indexOf("async function restoreBatchQueue"),app.indexOf("async function clearBatchQueue")), /deleteImportChunks\(q\.id\);await deleteJob\(q\.id\)/, "La restauration ne doit plus effacer automatiquement les fichiers incomplets");
  assert.match(app, /pdfs:queueItem\.pdfs\|\|\[\]/, "Les métadonnées des PDF supplémentaires doivent être conservées pour nettoyage après enregistrement");
  assert.match(app, /Array\.isArray\(storageFiles\?\.pdfs\)\?storageFiles\.pdfs\.slice\(\)/, "Le nettoyage doit utiliser les références des PDF supplémentaires, pas les blobs reconstruits");
});
check("Nettoyage des imports terminés sans perte des fiches enregistrées", () => {
  assert.match(app, /const cleaned=await cleanupImportedQueueChunks\(q,extraPdfMetas\);/, "Les morceaux temporaires doivent être nettoyés après la transaction d'enregistrement");
  assert.match(app, /Le marqueur imported reste dans IndexedDB jusqu’à la sauvegarde du résultat/, "Le marqueur doit rester jusqu’à la confirmation du bilan");
  assert.match(app, /const completed=jobs\.filter\(q=>q\.imported\);for\(const q of completed\)\{[\s\S]*?const cleaned=await cleanupImportedQueueChunks\(q\);if\(cleaned\)\{try\{await deleteJob\(q\.id\);/, "Les marqueurs terminés doivent être nettoyés après récupération du bilan");
  assert.match(app, /const remaining=batchQueue\.filter\(q=>!q\.imported&&q\.kind!==\"orphan-pdf\"\)\.length/, "Le bilan doit distinguer les vidéos restantes des PDF isolés");
  assert.match(app, /await renderBatchPreview\(\);await renderHome\(\);/, "La file affichée doit être actualisée après l'import");
});


check("V10.99 — réassociation non destructive des sources manquantes", () => {
  assert.match(app, /async function repairImportDiagnosticSource\(/, "La réparation ciblée d’une source doit exister");
  assert.match(app, /Number\(file\.size\)!==Number\(current\.size\)/, "La taille de la source doit être comparée avant association");
  assert.match(app, /await loadChunkedFile\(staged\)/, "Le fichier temporaire doit être relu avant validation");
  assert.match(app, /job\.cleanupMetas=\[\.\.\.\(job\.cleanupMetas\|\|\[\]\),oldMeta\]/, "L’ancienne source doit rester référencée pour un nettoyage ultérieur contrôlé");
  assert.match(app, /data-diagnostic-repair-role/, "Le diagnostic doit permettre de choisir le rôle à réparer");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});

check("V10.108 — réconciliation des lots et historique local non destructif", () => {
 assert.match(app,/function loadBatchImportHistory\(/,"Historique local des bilans disponible");
 assert.match(app,/wukong-batch-import-history-v1/,"Historique des lots conservé séparément");
 assert.match(app,/async function reconcileLastBatchImport\(/,"Réconciliation des travaux et résultats");
 assert.match(app,/file\.result=status/,"La réconciliation doit persister le statut final de chaque fichier source");
 assert.match(app,/const manifestCompleted=sourceRows\.filter\(item=>\["saved","duplicate"\]\.includes\(item\.status\)\)\.length/,"Le compteur des sources intégrées doit être calculé depuis les résultats réconciliés");
 assert.match(app,/version:"10\.\d+"/,"L'export JSON doit annoncer la version courante de l'application");
 assert.match(app,/PDF candidats à confirmer/,"Le bilan doit rendre visibles les PDF candidats");
 assert.match(app,/unreportedItems/,"Travaux en attente sans résultat identifiés");
 assert.match(app,/missingTechniqueReferences/,"Références de fiches contrôlables");
 assert.match(app,/exportBatchReconciliation\(/,"Export JSON de la réconciliation");
 assert.match(html,/id="reconcileBatchBtn"/,"Action accessible dans l’interface");
 assert.match(html,/id="batchReconciliation"/,"Zone de résultat présente");
 assert.match(app,/const initialReport=\{batchId,input:\{extracted:unique\.length,videos:videos\.length,pdfs:pdfs\.length,texts:texts\.length,queueItems:batchQueue\.length,videoQueueItems:batchQueue\.filter\(item=>item\.kind!=="orphan-pdf"\)\.length,orphanPdfItems:batchQueue\.filter\(item=>item\.kind==="orphan-pdf"\)\.length\},manifest:preparedManifest,results:\[\],createdAt:Date\.now\(\)\}/,"Bilan initial créé dès la préparation du lot avec les compteurs détaillés");
 assert.match(css,/\.batch-reconciliation/,"Résultat lisible sur mobile");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.109 — centre de maintenance priorisé et export enrichi", () => {
 assert.match(app,/const recommendations=\[\]/,"Les recommandations de maintenance doivent être calculées");
 assert.match(app,/Intégrité de fichiers à contrôler/,"Les anomalies d’intégrité doivent être prioritaires");
 assert.match(app,/Analyses Gemini en erreur/,"Les erreurs Gemini doivent être distinguées des fichiers corrompus");
 assert.match(app,/Aucun nettoyage automatique n’est effectué/,"Les morceaux orphelins ne doivent jamais être supprimés automatiquement");
 assert.match(app,/class="import-maintenance /,"Le centre de maintenance doit être visible dans le diagnostic");
 assert.match(app,/maintenance:JSON\.parse\(host\.dataset\.maintenance\|\|"null"\)/,"L’export diagnostic doit inclure les recommandations et les compteurs");
 assert.match(css,/\.import-maintenance/,"Le centre de maintenance doit rester lisible sur mobile");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.110 — manifeste individuel des fichiers sources de chaque lot", () => {
 assert.match(app,/function buildBatchSourceManifest\(/,"Chaque fichier extrait doit avoir une entrée de manifeste");
 assert.match(app,/queueItemIds:jobs\.map\(job=>job\.id\)/,"Le manifeste doit conserver toutes les fiches liées à une source partagée");
 assert.match(app,/candidateQueueItemIds=candidates\.map\(job=>job\.id\)/,"Les candidats ambigus doivent être tracés séparément des associations confirmées");
 assert.match(app,/sourceIds:\[videoSource,pdfSource,descriptorSource\]/,"Les PDF candidats ne doivent pas être déclarés associés avant sélection");
 assert.match(app,/sourceId:sourceIds\.get\(candidate\)\|\|null/,"Chaque candidat PDF doit conserver son identifiant source d’origine");
 assert.match(app,/reconciledAssociations=associations/,"La réconciliation doit détailler le résultat de chaque fiche associée");
 assert.match(app,/sourceIds=new Map\(unique\.map/,"Les sources doivent avoir un identifiant dans le lot");
 assert.match(app,/sourceIds:\[videoSource,pdfSource,descriptorSource/,"Les sources associées doivent être reliées au travail");
 assert.match(app,/manifest:preparedManifest/,"Le manifeste doit être conservé dans le bilan du lot");
 assert.match(app,/source\.result=status/,"Le manifeste doit être actualisé après chaque résultat");
 assert.match(app,/manifestUnassigned/,"Les fichiers extraits sans association doivent être comptés");
 assert.match(app,/sources tracées/,"Le nombre de sources doit être visible dans la réconciliation");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});
check("V10.111 — export CSV du manifeste source", () => {
 assert.match(app,/function exportBatchSourceManifestCsv\(/,"L’export CSV du manifeste doit être disponible");
 assert.match(app,/Toutes les tâches associées/,"Le CSV doit exposer toutes les associations d'une source partagée");
 assert.match(app,/Candidats à vérifier/,"Le CSV doit distinguer les candidats ambigus des associations confirmées");
 assert.match(app,/resultsById\.get\(id\)/,"Le CSV doit détailler le résultat de chaque tâche associée");
 assert.match(app,/candidatePdfCount/,"Le bilan visuel doit distinguer les PDF candidats des PDF isolés");
 assert.match(app,/text\/csv;charset=utf-8/,"Le manifeste doit être exporté en CSV UTF-8");
 assert.match(app,/data-export-batch-manifest-csv/,"L’action d’export CSV doit être visible après réconciliation");
 assert.match(app,/Fichier source.*Type MIME.*Taille/,"Le CSV doit inclure les métadonnées des fichiers sources");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});
check("V10.112 — finalisation du bilan résistante aux fermetures brutales", () => {
 assert.match(app,/async function commitImportedQueueItem\(q,technique=null,reportResult=null\)/,"Le commit doit conserver les informations de résultat attendues");
 assert.match(app,/importResultStatus:reportResult\?\.status\|\|"saved"/,"Le résultat attendu doit être écrit avec le marqueur importé");
 assert.match(app,/Le marqueur imported reste dans IndexedDB jusqu’à la sauvegarde du résultat/,"Le travail terminé ne doit plus être supprimé avant l’écriture du bilan");
 assert.match(app,/q\.cleanupPending=!cleaned/,"Le marqueur doit rester si le nettoyage des morceaux n’est pas terminé");
 assert.match(app,/reportSaved&&!item\.cleanupPending/,"Le marqueur ne doit être supprimé qu’après le bilan et le nettoyage complet");
 assert.match(app,/recoveredAfterInterruption:true/,"Un résultat manquant doit être reconstitué au redémarrage");
 assert.match(app,/return true;\}catch\(error\).*return false;\}\}/,"La sauvegarde du bilan doit signaler explicitement son succès ou son échec");
 assert.match(app,/Bilan non sauvegardé : le marqueur importé reste dans IndexedDB/,"Un bilan non sauvegardé ne doit pas entraîner la suppression du marqueur de reprise");
 assert.match(app,/Bilan du lot absent ou différent ; marqueur importé conservé/,"Le marqueur doit rester si le bilan source est introuvable");
 assert.match(app,/Résultat enregistré ; le marqueur importé sera nettoyé au prochain démarrage/,"Un échec de nettoyage ne doit pas annuler le résultat enregistré");
 assert.match(app,/report\.results\.some\(item=>String\(item\.id\)===String\(q\.id\)\)/,"La récupération doit éviter les résultats en double");
 assert.match(app,/await commitImportedQueueItem\(q,item,\{status:"saved"/,"Les nouvelles fiches doivent enregistrer leur résultat attendu dans le marqueur");
 assert.match(app,/await commitImportedQueueItem\(q,linked\?videoMatch:null,\{status:"duplicate"/,"Les compléments doivent conserver leur statut doublon");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Le cache PWA doit être renouvelé");
});

check("V10.113 — réconciliation détaillée de chaque fichier source", () => {
 assert.match(app,/const sourceRows=manifest\.map\(file=>/,"Chaque fichier du manifeste doit recevoir un état réconcilié");
 assert.match(app,/resultsById\.get\(key\)/,"Le résultat du travail associé doit être rapproché de chaque fichier");
 assert.match(app,/sourceCounts=\{saved:/,"Les sources doivent être comptées par état réel");
 assert.match(app,/sourceIssues=sourceRows\.filter/,"Les sources en attente, en erreur ou non associées doivent être listées");
 assert.match(app,/manifestMismatch=extracted!=null&&Number\(extracted\)!==manifest\.length/,"Un manifeste absent ou incomplet doit être signalé par le calcul comportemental");
 assert.match(app,/reconciledStatus=status/,"L’état calculé doit être conservé pour l’export");
 assert.match(app,/Statut réconcilié/,"Le CSV doit pouvoir présenter l’état calculé");
 assert.match(css,/\.reconciliation-warning/,"Les écarts de comptage doivent être visibles sur mobile");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.114 — diagnostic précis des morceaux orphelins", () => {
 assert.match(app,/indexes:\[\.\.\.summary\.sizes\.keys\(\)\]/,"Les index des morceaux doivent être exportés");
 assert.match(app,/duplicateIndexes:Math\.max/,"Les index dupliqués doivent être détectés");
 assert.match(app,/invalidIndex:summary\.invalidIndex/,"Les index invalides doivent être signalés");
 assert.match(app,/item\.indexes\.join/,"Les index doivent être visibles dans le centre de maintenance");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.115 — export non destructif des groupes orphelins", () => {
 assert.match(app,/async function exportOrphanedChunkGroup\(jobId,role\)/,"Fonction de récupération des morceaux absente");
 assert.match(app,/indexes\.some\(\(value,index\)=>value!==index\)/,"L’export doit refuser les index manquants ou désordonnés");
 assert.match(app,/unknown-completeness\.bin/,"Le fichier exporté doit signaler que sa complétude est inconnue");
 assert.match(app,/Aucun morceau ne sera supprimé/,"L’export doit garantir l’absence de suppression");
 assert.match(app,/data-orphan-export=/,"L’action d’export doit être visible");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

if (process.exitCode) process.exit(process.exitCode);
check("V10.148 — réanalyse complète et non destructive des PDF de la file", () => {
  assert.match(html, /id="reanalyzeAllBatchPdfsBtn"/, "Bouton de réanalyse complète absent");
  assert.match(app, /async function reanalyzeAllBatchPdfs\(\)/, "Action de réanalyse forcée absente");
  const start=app.indexOf("async function reanalyzeAllBatchPdfs("), end=app.indexOf("async function analyzeBatchPdfWithGemini(",start), source=app.slice(start,end);
  assert.match(source, /geminiAnalysisStatus:"pending"/, "La réanalyse ne réinitialise pas le statut d’analyse");
  assert.match(app, /await saveJobsAtomically\(updates\)/, "Les demandes de réanalyse doivent être persistées atomiquement avant le lancement");
  assert.match(source, /!q\.imported&&q\.pdf&&!q\.pdfAmbiguous/, "La réanalyse doit se limiter aux PDF présents, non ambigus et non intégrés");
  assert.match(app, /\$\("#reanalyzeAllBatchPdfsBtn"\)\.onclick=reanalyzeAllBatchPdfs/, "Le bouton n’est pas relié à son action");
  assert.match(app, /geminiReanalysisRequestedAt/, "La demande de réanalyse n’est pas tracée");
  assert.match(app, /await analyzeBatchPdfWithGemini\(\)/, "La réanalyse ne relance pas le moteur d’analyse existant");
});
check("V10.148 — file compacte et accès direct au début / à la fin", () => {
  assert.match(css, /\.batch-preview\{[^}]*max-height:230px[^}]*overflow:auto/, "La file n’a pas de hauteur compacte avec défilement interne");
  assert.match(css, /\.batch-preview\{[^}]*max-height:190px/, "La hauteur mobile compacte est absente");
  assert.match(app, /data-batch-scroll="top"/, "Raccourci vers le début absent");
  assert.match(app, /data-batch-scroll="bottom"/, "Raccourci vers la fin absent");
  assert.match(app, /scrollIntoView\(\{block:jump\.dataset\.batchScroll/, "Les raccourcis de navigation ne sont pas opérationnels");
  assert.match(html, /version 10\.183/, "Version visible non actualisée");
  assert.match(sw, /wukong-shell-v10-184/, "Cache PWA non actualisé");
});

check("V10.149 — précontrôle obligatoire et restauration non destructive avant réanalyse", () => {
 assert.match(app,/function calculateBatchReanalysisReadiness\(/,"Calcul de précontrôle absent");
 const start=app.indexOf("function calculateBatchReanalysisReadiness("),end=app.indexOf("\nfunction batchReanalysisSignature(",start),source=app.slice(start,end);
 const context={};vm.runInNewContext(source+";globalThis.calculateBatchReanalysisReadiness=calculateBatchReanalysisReadiness;",context);
 const calc=context.calculateBatchReanalysisReadiness;
 const good={candidateCount:4,keyAvailable:true,databaseAvailable:true,missingJobs:0,unreadablePdfs:0,storageWritable:true,freeBytes:20*1024*1024};
 assert.equal(calc(good).ready,true,"Un lot intégralement vérifié doit être autorisé");
 for(const change of [{keyAvailable:false},{databaseAvailable:false},{missingJobs:1},{unreadablePdfs:1},{storageWritable:false},{freeBytes:1024}])assert.equal(calc({...good,...change}).ready,false,"Un contrôle essentiel défaillant doit bloquer le lancement");
 assert.match(app,/async function verifyBatchReanalysisReady\(/,"Vérification réelle avant réanalyse absente");
 assert.match(app,/await loadChunkedFile\(q\.pdf\)/,"Les PDF ne sont pas relus depuis le stockage");
 assert.match(app,/await validatePdfFile\(file\)/,"Les PDF ne sont pas validés avant envoi");
 assert.match(app,/await testBatchJobStoreWrite\(\)/,"Le stockage n’est pas testé en écriture");
 assert.match(app,/await saveJobsAtomically\(updates\)/,"La sauvegarde préalable des fiches n’est pas atomique");
 assert.match(app,/parsedBeforeReanalysis/,"Les champs précédents ne sont pas sauvegardés");
 assert.match(app,/data-batch-restore-reanalysis/,"La restauration des anciennes fiches est absente");
 assert.match(app,/batchReanalysisPreflight\.signature!==signature/,"Le contrôle ne devient pas invalide si la file change");
 assert.match(html,/id="verifyBatchReanalysisBtn"/,"Le bouton de précontrôle est absent");
 assert.match(html,/id="batchReanalysisPreflight"/,"Le bilan du précontrôle est absent");
 assert.match(html,/version 10\.183/,"Version visible non actualisée");
 assert.match(sw,/wukong-shell-v10-184/,"Cache PWA non actualisé");
});

check("V10.150 — intégrité réelle des morceaux médias après écriture", () => {
  const start=app.indexOf("function calculateChunkPersistenceIntegrity("),end=app.indexOf("\nasync function verifyChunkedFilePersistence",start);
  assert.ok(start>=0&&end>start,"Calcul pur de persistance des morceaux absent");
  const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.calculateChunkPersistenceIntegrity=calculateChunkPersistenceIntegrity;",context);
  const calc=context.calculateChunkPersistenceIntegrity,chunk=1024*1024;
  let result=calc({size:chunk+3},[{index:0,blob:{size:chunk}},{index:1,blob:{size:3}}]);
  assert.equal(result.ok,true,"Deux morceaux complets doivent être acceptés");
  assert.equal(result.actualBytes,chunk+3);
  result=calc({size:chunk+3},[{index:0,blob:{size:chunk}}]);
  assert.equal(result.ok,false,"Un morceau manquant doit être refusé");
  result=calc({size:chunk+3},[{index:0,blob:{size:chunk}},{index:1,blob:{size:2}}]);
  assert.equal(result.ok,false,"Un morceau tronqué doit être refusé");
  result=calc({size:chunk+3},[{index:0,blob:{size:chunk}},{index:1,blob:{size:3}},{index:2,blob:{size:1}}]);
  assert.equal(result.ok,false,"Un morceau supplémentaire doit être refusé");
  assert.match(app,/await verifyChunkedFilePersistence\(persistedMeta\)/,"Les fichiers importés hors ZIP ne sont pas relus après écriture");
  assert.match(app,/async function storeZipEntryInChunks[\s\S]*?await verifyChunkedFilePersistence\(persistedMeta\)/,"Les entrées ZIP ne sont pas relues après extraction");
  assert.match(app,/function calculateChunkPersistenceIntegrity\(meta,records=\[\]\)/,"Le même contrôle n’est pas réutilisé à la relecture");
  assert.match(app,/Les données conservées dans la file n’ont pas été supprimées/,"Le message d’erreur ne protège pas explicitement les sources");
});
check("V10.150 — ergonomie de navigation des grandes files sur mobile", () => {
  assert.match(css,/\.batch-filter-panel\{[^}]*position:sticky/,"Les filtres ne restent pas accessibles pendant le défilement");
  assert.match(css,/\.batch-preview\{[^}]*overscroll-behavior-y:contain/,"Le défilement de la file n’est pas isolé");
  assert.match(css,/@media\(max-width:600px\)[\s\S]*?\.batch-filter-chip\{min-height:40px/,"Les filtres ne sont pas adaptés au tactile mobile");
  assert.match(app,/data-batch-scroll="top"/,"Accès direct au début absent");
  assert.match(app,/data-batch-scroll="bottom"/,"Accès direct à la fin absent");
  assert.match(html,/version 10\.183/,"Version visible non actualisée");
  assert.match(sw,/wukong-shell-v10-184/,"Cache PWA non actualisé");
});

check("V10.151 — conservation des sources lors d’une interruption", () => {
  const start=app.indexOf("function attachStagedImportMeta("),end=app.indexOf("\nasync function recordStagedImportMeta",start);
  assert.ok(start>=0&&end>start,"Association des médias aux marqueurs de préparation absente");
  const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.attachStagedImportMeta=attachStagedImportMeta;",context);
  const attach=context.attachStagedImportMeta,job={id:"job-1"};
  attach(job,"video",{name:"combat.mp4",size:12,jobId:"job-1",role:"video"});
  assert.equal(job.video.name,"combat.mp4","La vidéo doit rester référencée dès sa persistance");
  attach(job,"pdf-candidate-0",{name:"fiche.pdf",size:7,jobId:"job-1",role:"pdf-candidate-0"});
  assert.equal(job.pdfCandidates[0].meta.name,"fiche.pdf","Les PDF candidats doivent rester référencés pendant la préparation");
  assert.match(app,/async function recordStagedImportMeta\([\s\S]*?job\.state="interrupted";job\.activationState="staging";job\.preparationOnly=true/,"Une source en échec ne crée pas de marqueur de récupération isolé");
  assert.match(app,/async function persistBlobInChunks\([\s\S]*?recordStagedImportMeta\(jobId,role,partialMeta,error\)/,"Un échec d’écriture classique ne conserve pas ses métadonnées partielles");
  assert.match(app,/async function storeZipEntryInChunks\([\s\S]*?recordStagedImportMeta\(jobId,role,partialMeta,error\)/,"Un échec d’extraction ZIP ne conserve pas ses métadonnées partielles");
  const persist=app.slice(app.indexOf("async function persistBlobInChunks("),app.indexOf("\nasync function loadChunkedFile",app.indexOf("async function persistBlobInChunks(")));
  const zip=app.slice(app.indexOf("async function storeZipEntryInChunks("),app.indexOf("\nconst $=",app.indexOf("async function storeZipEntryInChunks(")));
  assert.doesNotMatch(persist,/deleteImportChunks\(jobId,role\)/,"Un échec d’écriture ne doit pas effacer les morceaux déjà sauvegardés");
  assert.doesNotMatch(zip,/deleteImportChunks\(jobId,role\)/,"Un échec ZIP ne doit pas effacer les morceaux déjà sauvegardés");
  assert.match(persist,/catch\(error\)\{await recordStagedImportMeta\(jobId,role,persistedMeta,error\);throw error;\}/,"Un échec de vérification après écriture doit aussi conserver la source");
  const prepare=app.slice(app.indexOf("async function prepareBatch("),app.indexOf("\nasync function cleanupImportedQueueChunks",app.indexOf("async function prepareBatch(")));
  assert.match(prepare,/Préparation interrompue : sources et morceaux conservés hors de la file active/,"Le lot interrompu n’est pas marqué comme récupérable et isolé");
  assert.doesNotMatch(prepare,/for\(const id of createdIds\)\{try\{await deleteImportChunks/,"L’échec de préparation détruit encore les morceaux");
  assert.match(app,/batchQueue=jobs\.filter\(q=>q\.state!==\"retired\"&&!q\.imported&&!q\.preparationOnly\)/,"Les lots incomplets doivent rester hors de la file active");
  assert.match(app,/data-diagnostic-verify=/,"L’interface ne permet pas de vérifier les médias conservés");
  assert.match(html,/version 10\.183/,"Version visible non actualisée");
  assert.match(sw,/wukong-shell-v10-184/,"Cache PWA non renouvelé");
});


check("V10.174 — historique complet conservé au-delà de vingt lots et quota non destructif",()=>{
 const start=app.indexOf("function mergeBatchReportEntries("),end=app.indexOf("function calculateBatchIntegrity(",start);
 assert.ok(start>=0&&end>start,"Fonctions de persistance introuvables");
 const source=app.slice(start,end),warnings=[];
 const initial=Array.from({length:25},(_,i)=>({batchId:"lot-"+i,createdAt:i,results:[{id:"job-"+i}]}));
 const historyKey="wukong-batch-import-history-v1",lastKey="wukong-last-batch-import-report";
 const storage=new Map([[historyKey,JSON.stringify(initial)],[lastKey,JSON.stringify(initial[24])]]);
 const context={localStorage:{getItem:key=>storage.has(key)?storage.get(key):null,removeItem:key=>storage.delete(key),setItem(key,value){value=String(value);if(key===historyKey&&context.quotaLimit!==null&&value.length>context.quotaLimit)throw new Error("QuotaExceededError");storage.set(key,value);}},console:{warn:(...args)=>warnings.push(args)},quotaLimit:null};
 vm.runInNewContext(source+"\nglobalThis.persistBatchImportReport=persistBatchImportReport;",context);
 assert.equal(context.persistBatchImportReport({batchId:"lot-25",createdAt:25,results:[{id:"job-25"}]}),true);
 assert.equal(JSON.parse(storage.get(historyKey)).length,26,"Les bilans au-delà de vingt doivent tous rester présents");
 const beforeHistory=storage.get(historyKey),beforeLast=storage.get(lastKey);
 context.quotaLimit=beforeHistory.length+10;
 assert.equal(context.persistBatchImportReport({batchId:"lot-26",createdAt:26,results:[{id:"job-26"}]}),false,"Un quota insuffisant doit bloquer la sauvegarde");
 assert.equal(storage.get(historyKey),beforeHistory,"Un quota doit restaurer intégralement l'historique précédent");
 assert.equal(storage.get(lastKey),beforeLast,"Un quota doit préserver le dernier bilan");
 assert.ok(warnings.length>0,"L'échec doit être signalé");
 assert.doesNotMatch(app,/history\.slice\(-20\)/,"Aucune éviction silencieuse des anciens bilans");
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});


check("V10.174 — restauration ZIP conserve l’historique brut même s’il est corrompu",()=>{
 const start=app.indexOf("async function prepareBatch("),end=app.indexOf("\n}\nasync function cleanupImportedQueueChunks",start);
 assert.ok(start>=0&&end>start,"Parcours de préparation ZIP introuvable");
 const prepare=app.slice(start,end);
 assert.match(prepare,/previousHistoryRaw=localStorage\.getItem\("wukong-batch-import-history-v1"\)/,"Le contenu brut de l’historique doit être capturé avant la préparation");
 assert.match(prepare,/if\(previousHistoryRaw===null\)localStorage\.removeItem\("wukong-batch-import-history-v1"\);else localStorage\.setItem\("wukong-batch-import-history-v1",previousHistoryRaw\)/,"Le rollback doit restaurer exactement l’historique brut, même invalide");
 assert.doesNotMatch(prepare,/localStorage\.setItem\("wukong-batch-import-history-v1",JSON\.stringify\(previousHistory\)\)/,"Le rollback ne doit jamais remplacer un historique illisible par un tableau vide");
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.182 — chemins source conservés dans les références et l’historique de réparation",()=>{
 const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nfunction buildBatchStorageIntegrityDiagnostic(",start);
 assert.ok(start>=0&&end>start,"Le constructeur du diagnostic structurel doit exister");
 const builder=app.slice(start,end);
 assert.match(builder,/sourcePathsAvailable:\[job\.video,job\.pdf,job\.descriptor/,"Le diagnostic doit compter les chemins des médias principaux");
 assert.match(builder,/job\.cleanupMetas/,"Le diagnostic doit examiner les métadonnées de nettoyage");
 assert.match(builder,/job\.repairHistory/,"Le diagnostic doit examiner l’historique des réparations");
 assert.match(builder,/job\.textCandidates/,"Le diagnostic doit examiner les candidats descriptifs");
 assert.match(builder,/job\.descriptorCandidates/,"Le diagnostic doit examiner les candidats descriptifs historiques");
 assert.match(builder,/sourcePathEntries:/,"Le diagnostic doit exporter les chemins disponibles avec leur rôle");
 assert.match(builder,/relativePath:item\.meta\.webkitRelativePath/,"Le chemin relatif doit être conservé dans l’export");
 assert.match(builder,/archiveName:item\.meta\.archiveName\?\?job\.archiveName/,"Le nom d’archive doit être conservé lorsqu’il existe");
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});
console.log("\nAudit Wukong terminé.");

check("Accès mobile direct à l'importation en masse", () => {
  assert.match(html, /id="topBulk"[^>]*data-view="bulk"|id="topBulk"/, "Le bouton Import ZIP doit être présent dans la barre supérieure mobile");
  assert.match(app, /\$\("#topBulk"\)\.onclick=\(\)=>go\("bulk"\)/, "Le bouton Import ZIP doit ouvrir la vue d'importation en masse");
  assert.match(html, /id="bulkView"/, "La vue d'importation en masse doit rester disponible");
});
check("Aperçu vidéo visible et clairement identifiable dans les cartes", () => {
  assert.match(app, /video-play-indicator/, "Un indicateur visuel de lecture doit apparaître sur les cartes vidéo");
  assert.match(css, /\.tech-thumb\.video-preview\{height:178px/, "Les aperçus vidéo doivent être plus hauts sur grand écran");
  assert.match(css, /\.tech-thumb\.video-preview\{height:158px/, "Les aperçus vidéo doivent rester lisibles sur mobile");
  assert.match(css, /\.video-play-indicator/, "Le repère visuel de lecture doit être stylé");
});

check("Priorité de l'aperçu vidéo lorsqu'une fiche contient vidéo et photo", () => {
  const cardSource = app.slice(app.indexOf("function card(t)"), app.indexOf("function activateCardVideoPreviews"));
  assert.ok(cardSource.includes("video=media.find(") && cardSource.includes("thumb=!video&&media.find("), "La vidéo doit être prioritaire sur la photo dans la carte");
});


check("Recherche de la file inclut les titres corrigés et les noms de fichiers", () => {
  assert.match(app, /q=batchQueue\.find\(item=>String\(item\.id\)===row\.dataset\.batchRow\),searchText=normalizeSearchText\(\[row\.textContent,q\?\.parsed\?\.name,q\?\.video\?\.name,q\?\.pdf\?\.name/,
    "La recherche doit inclure le titre courant et les noms des fichiers, même après correction");
  assert.match(app, /const matchesSearch=!query\|\|searchText\.includes\(query\)/,
    "Le filtre de recherche doit utiliser les données actualisées de l'élément");
});
check("Compteur Tous inclut les PDF orphelins visibles", () => {
  assert.match(app, /data-batch-filter="all">Tous <b>'\+batchQueue\.length\+/,
    "Le compteur Tous doit correspondre au nombre total de lignes, y compris les PDF isolés");
  assert.match(app, /const counts=\{all:rows\.length,duplicates:/,
    "Le compteur dynamique Tous doit rester aligné sur les lignes affichées");
});


check("Intégrité stricte des morceaux des fichiers volumineux", () => {
  assert.match(app, /function calculateChunkPersistenceIntegrity\(meta,records=\[\]\)/,
    "Le calcul partagé du nombre de morceaux et des octets attendus est absent");
  assert.match(app, /ordered\.every\(\(item,index\)=>Number\(item\.index\)===index&&Number\(item\.blob\?\.size\|\|0\)===Math\.min\(CHUNK_SIZE,total-index\*CHUNK_SIZE\)\)/,
    "Chaque morceau doit être présent, dans l’ordre et à la taille attendue");
  assert.match(app, /Fichier temporaire incomplet ou morceaux désordonnés/,
    "Une corruption doit être signalée sans effacer les morceaux conservés");
});

check("V10.95 — centre de diagnostic non destructif des imports ZIP", () => {
  assert.match(html, /id="importDiagnostics"/, "La zone de diagnostic des imports doit exister");
  assert.match(html, /id="refreshImportDiagnosticsBtn"/, "L’actualisation du diagnostic doit être accessible");
  assert.match(html, /id="exportImportDiagnosticsBtn"/, "L’export du rapport JSON doit être accessible");
  assert.match(app, /async function collectImportDiagnostics\(/, "Le diagnostic doit inventorier les travaux locaux");
  assert.ok(app.includes("summary.count===expected"), "L’intégrité des morceaux doit être contrôlée via les résumés IndexedDB");
  assert.match(app, /function exportImportDiagnostics\(/, "Le rapport de diagnostic doit pouvoir être exporté");
  assert.match(app, /renderImportDiagnostics\(\)/, "Le diagnostic doit se rafraîchir depuis l’interface");
  assert.match(css, /\.import-diagnostic-item/, "Les résultats doivent être lisibles sur mobile");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être versionné et renouvelé");
});

check("V10.96 — récupération guidée et ciblée des imports", () => {
  assert.match(app, /async function verifyImportDiagnosticJob\(/, "La vérification ciblée d’un import doit exister");
  assert.match(app, /async function retryImportDiagnosticGemini\(/, "La reprise Gemini ciblée doit exister");
  assert.match(app, /data-diagnostic-verify/, "L’action de vérification doit être affichée");
  assert.match(app, /data-diagnostic-gemini/, "L’action de reprise Gemini doit être affichée");
  assert.match(app, /analyzeBatchPdfWithGemini\(jobId\)/, "L’analyse doit pouvoir cibler un seul import");
  assert.match(app, /Aucun média source n’a été modifié/, "Le diagnostic doit rester non destructif");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être versionné et renouvelé");
});

check("V10.97 — diagnostic des imports sans chargement massif des blobs", () => {
  assert.match(app, /async function summarizeImportChunks\(/, "Le diagnostic doit parcourir les morceaux avec un curseur IndexedDB");
  assert.match(app, /openCursor\(\)/, "Le diagnostic ne doit pas utiliser getAll sur les blobs");
  assert.doesNotMatch(app, /const chunks=await committedStoreRequest\(CHUNK_STORE,"readonly",store=>store\.getAll\(\)\)/, "Le diagnostic ne doit pas charger tous les blocs simultanément");
  assert.match(app, /summary\.count===expected/, "Le nombre de morceaux doit rester contrôlé");
  assert.match(app, /summary\.bytes===size/, "La taille totale doit rester contrôlée");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être versionné et renouvelé");
});

check("V10.98 — reprise Gemini depuis le stockage et affichage du dernier diagnostic", () => {
  assert.match(app, /const stored=\(await allJobs\(\)\)\.find\(item=>String\(item\.id\)===String\(jobId\)\)/, "La reprise Gemini doit retrouver un travail persistant même si la file mémoire est vide");
  assert.match(app, /batchQueue\.push\(job\)/, "Le travail restauré doit être réinjecté dans la file active");
  assert.match(app, /await loadChunkedFile\(job\.pdf\)/, "Le PDF doit être vérifié avant de relancer Gemini");
  assert.match(app, /diagnosticLastCheck:job\.diagnosticLastCheck\|\|null/, "Le dernier contrôle doit être inclus dans le diagnostic");
  assert.match(app, /row\.diagnosticLastCheck\?/, "Le dernier contrôle doit être visible dans l'interface");
  assert.match(app, /diagnostic-last-check/, "Le dernier contrôle doit avoir un affichage dédié");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être versionné et renouvelé");
});


check("V10.100 — empreintes SHA-256 progressives et réparation vérifiée", () => {
  assert.match(app, /async function fingerprintBlobInChunks\(blob\)/, "L’empreinte doit être calculée par morceaux pour limiter la mémoire");
  assert.match(app, /async function storeZipEntryInChunks\(entry,meta,jobId,role,maxSize\)/, "Les fichiers extraits des ZIP doivent aussi être empreintés");
  assert.match(app, /chunkHashes\.push\(Array\.from\(new Uint8Array\(digest\)/, "Les empreintes doivent être calculées pendant l’extraction en flux");
  assert.match(app, /crypto\.subtle\.digest\("SHA-256"/, "Le calcul doit utiliser SHA-256");
  assert.match(app, /sha256-chunked-v1:/, "Le format d’empreinte doit être identifié et versionné");
  assert.match(app, /fingerprintAlgorithm:fingerprint\?"sha256-chunked-v1":null/, "Les métadonnées doivent conserver l’algorithme utilisé");
  assert.match(app, /const sameContent=!!oldFingerprint&&!!newFingerprint&&oldFingerprint===newFingerprint/, "La réparation doit comparer le contenu et non seulement la taille");
  assert.match(app, /L’identité du contenu ne peut pas être certifiée/, "Une ancienne source sans empreinte doit nécessiter une validation explicite");
  assert.match(app, /L’empreinte du fichier a changé pendant sa préparation/, "La source doit être recontrôlée avant de remplacer la référence");
  assert.match(app, /empreinte SHA-256 disponible/, "Le diagnostic doit indiquer si une empreinte est disponible");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.101 — réparation des PDF supplémentaires et candidats", () => {
  assert.match(app, /target:"pdfs:"\+index/, "Les PDF supplémentaires doivent être identifiés individuellement");
  assert.match(app, /target:"pdfCandidates:"\+index/, "Les PDF candidats doivent être identifiés individuellement");
  assert.match(app, /data-diagnostic-repair-target/, "L’interface doit transmettre la référence exacte du média");
  assert.match(app, /repairImportDiagnosticSource\(jobId,role,file,target=role\)/, "La réparation doit accepter une cible précise");
  assert.match(app, /job\.pdfs\[index\]=staged/, "Un PDF supplémentaire doit pouvoir être remplacé sans toucher aux autres");
  assert.match(app, /job\.pdfCandidates\[index\]=\{\.\.\.job\.pdfCandidates\[index\],name:staged\.name,size:staged\.size,meta:staged\}/, "Un PDF candidat doit être réassocié dans son entrée d’origine");
  assert.ok(app.includes("input.dataset.diagnosticRepairTarget||role"), "Le gestionnaire doit transmettre la cible sélectionnée");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.102 — réparation multiple guidée d’un import", () => {
  assert.match(app, /async function repairImportDiagnosticSources\(jobId,files\)/, "Une action de réparation multiple doit exister");
  assert.match(app, /data-diagnostic-repair-multiple=/, "Le diagnostic doit permettre de sélectionner plusieurs fichiers");
  assert.match(app, /multiple accept="video\/\*,\.pdf,application\/pdf,\.txt,\.md,\.json"/, "La sélection multiple doit accepter les vidéos et documents courants");
  assert.match(app, /sameName\.length===1\?sameName\[0\]:sameName\.length===0&&sameSize\.length===1\?sameSize\[0\]:null/, "Les associations doivent être uniques par nom ou taille et type");
  assert.match(app, /Associations proposées/, "Un aperçu doit précéder les réparations multiples");
  assert.match(app, /passed:stagedItems\.length,failed:0/, "Le bilan ne doit compter que les réparations validées ensemble");
  assert.match(app, /Fichiers ignorés/, "Les fichiers ambigus ou sans correspondance doivent être signalés");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.103 — réparation multiple préparée puis enregistrée atomiquement", () => {
  assert.match(app, /const stagedItems=\[\],confirmation=\[\],updated=\{\.\.\.job/, "Les réparations multiples doivent être préparées dans une structure temporaire");
  assert.match(app, /await loadChunkedFile\(staged\)/, "Chaque source doit être relue avant la validation groupée");
  assert.match(app, /Les fichiers seront tous préparés et vérifiés avant de modifier le travail/, "L’aperçu doit annoncer le principe de validation groupée");
  assert.match(app, /await saveJob\(updated\);committed=true/, "Les références doivent être sauvegardées en une seule fois après préparation");
  assert.match(app, /if\(!committed\)\{for\(const entry of stagedItems\)/, "Les fichiers temporaires doivent être nettoyés si la validation groupée échoue");
  assert.match(app, /updated\.diagnosticLastCheck=\{at:Date\.now\(\),passed:stagedItems\.length,failed:0/, "Le diagnostic doit enregistrer le résultat global de la réparation");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.104 — historique et annulation non destructive des réparations", () => {
  assert.match(app, /repairHistory=\[\.\.\.\(job\.repairHistory\|\|\[\]\),\{id:crypto\.randomUUID\(\),at:Date\.now\(\),kind:"single"/, "Une réparation individuelle doit être historisée");
  assert.match(app, /kind:"batch",status:"active",changes:stagedItems\.map/, "Une réparation groupée doit être historisée comme une seule opération");
  assert.match(app, /async function rollbackImportDiagnosticRepair\(jobId\)/, "L’annulation contrôlée doit être disponible");
  assert.match(app, /await loadChunkedFile\(change\.oldMeta\)/, "Les anciennes sources doivent être relues avant restauration");
  assert.match(app, /status:"rolled-back",rolledBackAt:Date\.now\(\)/, "L’historique doit conserver la trace des annulations");
  assert.match(app, /data-diagnostic-rollback=/, "L’interface doit proposer l’annulation de la dernière réparation");
  assert.match(app, /updated\.cleanupMetas\.push\(current\)/, "La source remplacée doit rester conservée après annulation");
  assert.match(app, /if\(committed\)toast|toast\(committed\?/, "Le retour utilisateur doit distinguer sauvegarde et actualisation");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.105 — reprise contrôlée des imports interrompus", () => {
  assert.match(app, /async function resumeInterruptedImportJob\(jobId\)/, "Une reprise ciblée des imports interrompus doit exister");
  assert.match(app, /data-diagnostic-resume=/, "Le diagnostic doit proposer une action de reprise");
  assert.match(app, /const hasMainSource=job\.kind==="orphan-pdf"\?!!job\.pdf:!!job\.video/, "La reprise doit vérifier la présence de la source principale");
  assert.match(app, /await loadChunkedFile\(meta\)/, "Chaque fichier doit être relu avant la reprise");
  assert.match(app, /await validatePdfFile\(file\)/, "Les PDF doivent être revalidés avant la reprise");
  assert.match(app, /job\.geminiAnalysisStatus==="running"\)job\.geminiAnalysisStatus="pending"/, "Une analyse interrompue doit redevenir reprenable");
  assert.match(app, /aucune analyse n’a été relancée automatiquement/, "La reprise ne doit pas retraiter les analyses déjà terminées");
  assert.match(app, /job\.state="staged";job\.recoveredAt=Date\.now\(\)/, "Un travail complet doit être remis à l’état prêt");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.106 — vérification de l’intégrité SHA-256 des fichiers stockés", () => {
  assert.match(app, /let passed=0,failed=0,fingerprintsVerified=0/, "Le contrôle doit distinguer lecture et empreintes vérifiées");
  assert.match(app, /const file=await loadChunkedFile\(meta\),actualFingerprint=await fingerprintBlobInChunks\(file\)/, "Le contenu stocké doit être reconstitué puis empreinté");
  assert.match(app, /actualFingerprint!==meta\.fingerprint/, "Une empreinte différente doit être signalée comme corruption");
  assert.match(app, /meta\.fingerprint=actualFingerprint;meta\.fingerprintAlgorithm="sha256-chunked-v1"/, "Les anciens imports lisibles doivent pouvoir recevoir une empreinte");
  assert.match(app, /fingerprintsVerified,messages/, "Le diagnostic doit conserver le nombre d’empreintes vérifiées");
  assert.match(app, /fingerprintsVerified\|\|0\).*empreinte\(s\) SHA-256 vérifiée\(s\)/, "Le nombre d’empreintes vérifiées doit être visible");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});


check("V10.116 — manifeste de récupération des morceaux orphelins", () => {
 assert.match(app,/wukong-orphan-recovery-manifest-v1/,"Le manifeste doit avoir un schéma versionné");
 assert.match(app,/chunkSizes:records\.map/,"Le manifeste doit conserver la taille de chaque morceau");
 assert.match(app,/chunkIndexes:records\.map/,"Le manifeste doit conserver les index des morceaux");
 assert.match(app,/fingerprintAlgorithm:fingerprint\?/,"Le manifeste doit préciser l’algorithme d’empreinte");
 assert.match(app,/completeness:"unknown"/,"La complétude inconnue doit être explicite");
 assert.match(app,/manifest\.json/,"Le manifeste doit être exporté en fichier compagnon");
 assert.match(app,/ne permet pas à lui seul de restaurer/,"Le manifeste ne doit pas promettre une restauration automatique");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.117 — validation détaillée avant export des morceaux orphelins", () => {
 assert.match(app,/const issues=\[\]/,"Les anomalies doivent être détaillées avant export");
 assert.match(app,/index dupliqué/,"Les index dupliqués doivent être explicitement signalés");
 assert.match(app,/index manquant ou séquence non continue/,"Les trous d’index doivent être explicitement signalés");
 assert.match(app,/morceau intermédiaire n’a pas la taille attendue/,"Les morceaux intermédiaires incomplets doivent être signalés");
 assert.match(app,/le groupe a changé depuis le dernier diagnostic/,"Un diagnostic périmé doit bloquer l’export");
 assert.match(app,/Aucune donnée n’a été modifiée/,"Le refus doit garantir la non-modification des données");
 assert.match(app,/try\{fingerprint=await fingerprintBlobInChunks\(blob\);\}/,"L’absence d’empreinte ne doit pas bloquer l’export du manifeste");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.118 — conserver les éléments en erreur et à vérifier dans la file", () => {
 const handlerStart=app.indexOf("const recordImportResult=async"),handlerEnd=app.indexOf("for(let i=0;i<chosen.length;i++)",handlerStart);const resultHandler=app.slice(handlerStart,handlerEnd);
 assert.match(resultHandler,/const terminalStatus=status==="saved"\|\|status==="duplicate"/,"Seuls les résultats terminaux peuvent déclencher le nettoyage");
 assert.match(resultHandler,/if\(!terminalStatus\).*conservé dans la file/s,"Les erreurs et éléments à vérifier doivent rester dans la file");
 assert.match(resultHandler,/else if\(reportSaved&&!item\.cleanupPending\)/,"Le nettoyage ne doit être atteint qu’après le branchement des statuts terminaux");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.119 — arrêt contrôlé du lot en cas de quota de stockage", () => {
 assert.match(app,/let added=0,duplicates=0,errors=0,storageBlocked=false/,"Le traitement doit suivre un arrêt de sécurité");
 assert.match(app,/i<chosen\.length&&!storageBlocked/,"Le lot doit s’arrêter dès le premier quota dépassé");
 assert.match(app,/e\?\.name==="QuotaExceededError"/,"L’erreur de quota doit être identifiée");
 assert.match(app,/Import suspendu automatiquement : espace de stockage insuffisant/,"L’utilisateur doit être informé de la suspension");
 assert.match(app,/éléments non traités restent dans la file/,"Les éléments non traités doivent rester disponibles");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.120 — filtre des imports en échec ou à reprendre", () => {
 assert.match(app,/function batchHasFailedImport\(q\)/,"Le statut d’échec doit être centralisé");
 assert.match(app,/data-batch-filter="failed"/,"Le filtre En échec doit être visible");
 assert.match(app,/data-batch-failed=/,"Chaque élément doit exposer son état de reprise");
 assert.match(app,/batchQueueFilter==="failed"\?failed:true/,"Le filtre doit isoler les éléments concernés");
 assert.match(app,/failed:videos\.filter\(batchHasFailedImport\)\.length/,"Le compteur doit être recalculé après modification");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.107 — inventaire non destructif des morceaux orphelins", () => {
  assert.match(app, /const orphanedChunks=\[\.\.\.grouped\.entries\(\)\]\.filter\(\(\[key\]\)=>!referencedChunkKeys\.has\(key\)\)/, "Les groupes IndexedDB sans travail référent doivent être identifiés");
  assert.match(app, /Object\.defineProperty\(rows,"orphanedChunks"/, "Le diagnostic doit transporter le rapport des morceaux orphelins");
  assert.match(app, /diagnostic-orphan-summary/, "Les morceaux orphelins doivent être visibles dans le diagnostic");
  assert.match(app, /host\.dataset\.orphanedChunks=JSON\.stringify\(orphanedChunks\)/, "Le rapport doit rester disponible pour l’export JSON");
  assert.match(app, /orphanedChunks:JSON\.parse\(host\.dataset\.orphanedChunks\|\|"\[\]"\)/, "L’export doit inclure les morceaux orphelins");
  assert.match(app, /Aucun nettoyage automatique n’est effectué/, "Aucun morceau orphelin ne doit être supprimé automatiquement");
  assert.match(css, /\.diagnostic-orphan-summary/, "Le rapport doit rester lisible sur mobile");
  assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Le cache PWA doit être renouvelé à chaque version");
});

check("V10.121 — filtre dédié aux PDF isolés dans la file", () => {
 assert.match(app,/data-batch-orphan-pdf="1"/,"Chaque PDF isolé doit être identifiable dans la file");
 assert.match(app,/data-batch-filter="orphan-pdf"/,"Un filtre PDF isolés doit être visible");
 assert.match(app,/batchQueueFilter==="orphan-pdf"\?orphanPdf:/,"Le filtre doit isoler les PDF sans vidéo");
 assert.match(app,/"orphan-pdf":batchQueue\.filter\(q=>q\.kind==="orphan-pdf"\)\.length/,"Le compteur PDF isolés doit refléter la file réelle");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.122 — validation de chaque PDF avant enregistrement", () => {
 const start=app.indexOf("async function importBatch()"),end=app.indexOf("\nfunction analyzePastedText()",start),body=app.slice(start,end);
 assert.match(body,/for\(const pdfFile of q\.pdfs\)\{const pdfValidation=await validatePdfFile\(pdfFile\);if\(!pdfValidation\.ok\)throw new Error\("PDF invalide/, "Chaque PDF associé doit être vérifié avant l’enregistrement");
 assert.ok(body.indexOf("validatePdfFile(pdfFile)")<body.indexOf("commitImportedQueueItem(q,item"), "La validation PDF doit précéder toute sauvegarde de la fiche");
 assert.match(app,/async function validatePdfFile\(file\)/,"Le contrôle de signature PDF doit être centralisé");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.123 — bilan distinct des vidéos et PDF isolés", () => {
 assert.ok(app.includes("report.input?.videoQueueItems"), "Le bilan doit distinguer les vidéos à intégrer");
 assert.ok(app.includes("report.input?.orphanPdfItems"), "Le bilan doit distinguer les PDF isolés");
 assert.ok(app.includes("orphanPdfRemaining=batchQueue.filter"), "Le bilan final doit compter les PDF isolés séparément");
 assert.ok(app.includes('btn.disabled=!batchQueue.some(q=>!q.imported&&q.kind!=="orphan-pdf")'), "L’action d’import vidéo doit être désactivée lorsqu’il ne reste que des PDF à rattacher");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Cache PWA renouvelé");
});


check("V10.124 — suggestions prudentes de rattachement des PDF isolés", () => {
 assert.match(app,/function suggestTechniqueForOrphanPdf\(pdfName,techniques\)/,"Le rapprochement des PDF isolés doit être centralisé");
 assert.match(app,/best\.common<2\|\|best\.dice<\.55/,"Une suggestion exige plusieurs mots communs ou une correspondance exacte");
 assert.match(app,/best\.dice-second\.dice<\.14/,"Les résultats trop proches ne doivent pas être proposés automatiquement");
 assert.match(app,/suggestTechniqueForOrphanPdf\(q\.pdf\?\.name\|\|\"\",existingTechniques\)/,"La file doit calculer une suggestion pour chaque PDF isolé");
 assert.match(app,/Vérifie avant de rattacher/,"La suggestion doit rester à confirmer par l'utilisateur");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.125 — création d’une fiche depuis un PDF isolé", () => {
 assert.match(app,/async function createTechniqueFromOrphanPdf\(id\)/,"Création depuis PDF isolé absente");
 assert.match(app,/data-orphan-create=/,"Action de création absente");
 assert.match(app,/validatePdfFile\(pdfFile\)/,"Validation PDF avant création absente");
 assert.match(app,/findExistingPdfByContent\(all,pdfFile\)/,"Détection des doublons PDF absente");
 assert.match(app,/await commitImportedQueueItem\(q,record\)/,"Sauvegarde atomique de la fiche et de la file absente");
 assert.match(app,/Le PDF reste dans la file/,"Conservation du PDF en cas d’échec absente");
 assert.match(app,/suggestOrphanPdfTitle\(/,"Préremplissage du titre absent");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.126 — analyse Gemini des PDF isolés", () => {
 assert.match(app,/async function analyzeOrphanPdfWithGemini\(id\)/,"Analyse Gemini dédiée aux PDF isolés absente");
 assert.match(app,/data-orphan-analyze=/,"Bouton d’analyse des PDF isolés absent");
 assert.match(app,/applyPdfAI\(q,result\)/,"Les champs extraits par Gemini doivent alimenter la fiche");
 assert.match(app,/geminiAnalysisStatus==="done"\?"préremplie depuis PDF — à vérifier"/,"La fiche doit rester à valider après analyse");
 assert.match(app,/pdfExtractedText:q\.pdfText\|\|""/,"Le texte PDF extrait doit être conservé dans la fiche");
 assert.match(app,/geminiPdfAnalysis:q\.aiResult\|\|null/,"Le résultat Gemini doit être conservé dans la fiche");
 assert.match(app,/Aucune vidéo n’est envoyée|aucune vidéo n’est envoyée/i,"L’analyse doit être limitée au PDF");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.127 — analyse en lot des PDF isolés", () => {
 assert.match(app,/batchQueue\.filter\(q=>!q\.imported&&q\.pdf&&!q\.pdfAmbiguous&&q\.geminiAnalysisStatus!=='done'/,"Le traitement en lot doit inclure les PDF isolés et les PDF associés aux vidéos");
 assert.match(app,/if\(q\.kind==="orphan-pdf"\)q\.parsed=q\.parsed\|\|/,"Les PDF isolés doivent disposer d’un objet de préremplissage avant analyse");
 assert.match(app,/const pending=batchQueue\.filter\(q=>!q\.imported&&q\.pdf&&!q\.pdfAmbiguous&&q\.geminiAnalysisStatus!=='done'\)\.length/,"Le compteur de reprise doit inclure les PDF isolés");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.133 — affichage intégral du manifeste ZIP", () => {
 assert.match(app,/const allSources=summary\.sourceRows\.length/,"La réconciliation doit préparer la liste de toutes les sources");
 assert.match(app,/allSources\+outstanding/,"La liste complète doit être affichée dans la réconciliation");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.134 — recherche et filtres du manifeste", () => {
 assert.match(app,/data-manifest-search/,"Recherche locale du manifeste présente");
 assert.match(app,/data-manifest-status/,"Filtre par état présent");
 assert.match(app,/title:job\?\.parsed\?\.name/,"Titres des fiches associées visibles");
 assert.match(app,/version:"10\.\d+",reconciliation:data/,"Export JSON à la version courante");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.135 — mode de sélection discret", () => {
 assert.match(app,/data-selection-mode-toggle/,"Bouton de mode sélection présent");
 assert.match(app,/librarySelectionMode\?html\.replace/,"Cases conditionnelles au mode sélection");
 assert.match(app,/classList\.toggle\("selection-mode",librarySelectionMode\)/,"Mode appliqué à la bibliothèque");
 assert.match(app,/if\(\$\("#showArchivedToggle"\)\)/,"Le rendu fonctionne hors du mode sélection");
});

check("V10.136 — outils de bibliothèque guidés", () => {
 assert.match(app,/<summary><span>Outils de bibliothèque<\/span>/,"Panneau d'outils clairement nommé");
 assert.match(app,/Contrôler la qualité de toute la bibliothèque/,"Contrôle qualité accessible hors sélection");
 assert.match(app,/Afficher les fiches archivées/,"Accès aux fiches archivées toujours disponible");
 assert.match(app,/Gérer plusieurs fiches/,"Mode de gestion groupée explicite");
 assert.match(app,/1\. Coche les fiches dans la liste\. 2\. Choisis une opération ci-dessous\./,"Étapes d'utilisation des actions groupées expliquées");
 assert.match(css,/V10\.136 — outils de bibliothèque explicites et guidés/,"Styles dédiés à la nouvelle organisation");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.137 — accès direct aux tâches depuis le manifeste", () => {
 assert.match(app,/data-open-batch-job/, "Actions pour ouvrir les tâches associées et candidates");
 assert.match(app,/manifest-task-actions/, "Actions visibles dans chaque ligne du manifeste");
 assert.match(app,/scrollIntoView\(\{behavior:"smooth",block:"center"\}\)/, "Navigation vers la tâche dans la file");
 assert.match(app,/Cette tâche n’est plus dans la file active/, "Retour explicite si la tâche n’est plus active");
 assert.match(css,/manifest-task-focus/, "Mise en évidence visuelle de la tâche ouverte");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'), "Cache PWA renouvelé");
});


check("V10.138 — récupération des bilans d’import manquants", () => {
 assert.match(app,/findImportedJobsMissingReports/,"Repérage des marqueurs intégrés sans résultat");
 assert.match(app,/rebuildImportedBatchReport/,"Reconstruction du bilan depuis les marqueurs locaux");
 assert.match(app,/knownStatus\?job\.importResultStatus:"review"/,"Un statut d’import inconnu doit rester à vérifier et ne jamais être déclaré intégré automatiquement");
 assert.match(app,/statusNeedsReview:!knownStatus/,"Les résultats reconstitués au statut inconnu doivent porter un indicateur de vérification");
 assert.match(app,/data-rebuild-import-report/,"Action explicite de récupération depuis le diagnostic");
 assert.match(app,/Aucun média n’a été supprimé ni réimporté/,"Confirmation de conservation des médias et absence de réimport");
 assert.match(css,/import-recovery-panel/,"Panneau de récupération adapté au mobile");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.139 — contrôle de cohérence des compteurs d’import", () => {
 assert.match(app,/manifestTaskIds=new Set/,"Les identifiants de tâches du manifeste doivent être dédupliqués");
 assert.match(app,/observedTaskIds=new Set/,"Les tâches retrouvées doivent être rapprochées des résultats et travaux locaux");
 assert.match(app,/duplicateResultIds/,"Les résultats dupliqués doivent être détectés");
 assert.match(app,/unaccountedManifestTasks/,"Les tâches sans résultat ni travail doivent être signalées");
 assert.match(app,/batch-integrity-panel/,"Un panneau de cohérence doit être affiché dans le bilan");
 assert.match(app,/Un écart est signalé, jamais corrigé par suppression/,"Aucune suppression automatique en cas d’écart");
 assert.match(css,/batch-integrity-metrics/,"Le panneau de contrôle doit rester lisible sur mobile");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.140 — contrôle préalable du manifeste ZIP", () => {
 assert.match(app,/function validatePreparedBatchManifest\(/,"Validation du manifeste avant activation du lot");
 assert.match(app,/Identifiants de tâches dupliqués/,"Les identifiants de tâches doivent être uniques");
 assert.match(app,/tâche\(s\) sans source associée/,"Les tâches sans source doivent bloquer la préparation");
 assert.match(app,/association\(s\) vers une tâche inexistante/,"Les références vers des tâches inconnues doivent bloquer la préparation");
 assert.match(app,/L’ancien import reste conservé/,"Un lot incohérent ne doit pas remplacer l’ancien import");
 assert.equal((app.match(/validatePreparedBatchManifest\(unique,batchQueue,sourceIds\)/g)||[]).length,2,"Les deux chemins de préparation doivent effectuer le contrôle");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.142 — récupération prudente après interruption", () => {
 assert.match(app,/const knownStatus=\["saved","duplicate","review","error"\]\.includes\(q\.importResultStatus\),status=knownStatus\?q\.importResultStatus:"review"/,"Un statut inconnu retrouvé au redémarrage doit rester à vérifier");
 assert.match(app,/statusNeedsReview:!knownStatus/,"Le bilan reconstruit après interruption doit signaler les statuts à contrôler");
 assert.match(app,/Statut d’origine inconnu : validation manuelle requise/,"Le libellé explique pourquoi une vérification manuelle est nécessaire");
 assert.match(app,/q\.descriptor\?\.name/,"Le nom des fichiers descriptifs doit être conservé dans le bilan");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.143 — activation du lot seulement après sauvegarde du bilan", () => {
 assert.match(app,/localStorage\.setItem\(historyKey,JSON\.stringify\(history\)\);[\s\S]*?localStorage\.setItem\(lastKey,JSON\.stringify\(savedReport\)\)/,"L’historique complet et le dernier bilan doivent être sauvegardés avant validation");
 assert.match(app,/if\(snapshotReady\)\{try\{if\(previousHistory===null\)localStorage\.removeItem\(historyKey\)/,"Une sauvegarde partielle doit tenter de restaurer l’historique précédent");
 assert.match(app,/if\(!persistBatchImportReport\(initialReport\)\)throw new Error/,"Un bilan initial non sauvegardé doit bloquer l’activation du nouveau lot");
 assert.equal((app.match(/if\(!persistBatchImportReport\(initialReport\)\)throw new Error/g)||[]).length,2,"Les deux parcours ZIP doivent bloquer si le bilan initial ne peut être sauvegardé");
 assert.match(app,/previousReport=loadLastBatchImportReport\(\);previousHistory=loadBatchImportHistory\(\);previousHistoryRaw=localStorage\.getItem\("wukong-batch-import-history-v1"\)/,"Le bilan précédent et la valeur brute sont mémorisés avant la préparation");
 assert.match(app,/if\(previousReport\)localStorage\.setItem\("wukong-last-batch-import-report",JSON\.stringify\(previousReport\)\)/,"Le bilan précédent est restauré si la validation du nouveau lot échoue");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});


check("V10.144 — préparation ZIP non activée isolée de la file active", () => {
 assert.match(app,/activationState:"staging"/,"Les tâches créées avant validation sont marquées comme temporaires");
 assert.match(app,/activationState:"active",preparationOnly:false/,"La validation atomique active les tâches du nouveau lot");
 assert.match(app,/const staging=q\.activationState==="staging"/,"La reprise distingue une préparation interrompue d’un import actif");
 assert.match(app,/if\(staging\)q\.preparationOnly=true/,"Les préparations incomplètes sont identifiées explicitement");
 assert.match(app,/!q\.preparationOnly/,"Les préparations non activées sont exclues de la file importable");
 assert.match(app,/lot ZIP non activé/,"Le diagnostic distingue les lots ZIP qui n’ont jamais été activés");
 assert.match(app,/Lots ZIP non activés/,"Le diagnostic explique que ces éléments ne sont pas mélangés à l’ancienne file");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-'),"Cache PWA renouvelé");
});

check("V10.145 — pause du lot si le bilan ne peut pas être sauvegardé", () => {
 assert.match(app,/if\(!reportSaved\)\{storageBlocked=true/, "Un échec de sauvegarde du bilan suspend immédiatement le lot");
 assert.match(app,/for\(let i=0;i<chosen\.length&&!storageBlocked;i\+\+\)/, "Aucun élément suivant n’est traité après la suspension");
 assert.match(app,/Bilan non sauvegardé : le marqueur importé reste dans IndexedDB/, "Le marqueur reste conservé pour la reprise");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-184"'), "Cache PWA V10.182 renouvelé");
});

check("V10.146 — réconciliation stricte sans compensation des compteurs", () => {
 assert.match(app,/manifestMissing=manifest\.length===0&&\(Number\(extracted\)>0/,"Un manifeste absent doit être détecté lorsque des sources sont annoncées");
 assert.match(app,/actual:manifestTaskIds\.size/,"Le nombre de tâches doit provenir des identifiants du manifeste");
 assert.match(app,/unlinkedResultTasks=\[\.\.\.resultTaskIds\]\.filter/,"Les résultats sans source doivent être détectés");
 assert.match(app,/unlinkedStoredTasks=\[\.\.\.storedTaskIds\]\.filter/,"Les travaux stockés sans source doivent être détectés");
 assert.match(app,/duplicateStoredTaskIds=batchJobs\.length-storedTaskIds\.size|duplicateStoredTaskIds=storedIds\.length-storedTaskIds\.size/,"Les identifiants de travaux dupliqués doivent être détectés");
 assert.match(app,/reportPersistenceOk:persistBatchImportReport\(report\)/,"La sauvegarde du bilan réconcilié doit être vérifiée");
 assert.match(app,/key:"links"/,"Les liens entre sources et tâches doivent faire partie du contrôle de cohérence");
 assert.match(app,/key:"report"/,"Un échec de sauvegarde du rapport doit empêcher le statut cohérent");
 assert.match(app,/version:"10\.183"/,"L’export de réconciliation doit annoncer la version courante");
 assert.ok(sw.includes('const CACHE="wukong-shell-v10-184"'),"Cache PWA V10.182 renouvelé");
});

check("V10.147 — scénarios comportementaux réels de réconciliation ZIP", () => {
 const source=app.slice(app.indexOf("function calculateBatchIntegrity("),app.indexOf("\nasync function reconcileLastBatchImport"));
 assert.ok(source.includes("function calculateBatchIntegrity"),"La fonction pure doit exister");
 const context={};vm.runInNewContext(source+";globalThis.calculateBatchIntegrity=calculateBatchIntegrity;",context);
 const calc=context.calculateBatchIntegrity;
 const base={input:{extracted:2,queueItems:1},manifest:[{id:"source-video",name:"video.mp4",queueItemIds:["job-1"]},{id:"source-pdf",name:"fiche.pdf",queueItemIds:["job-1"]}]};
 const oneJob=[{id:"job-1",batchId:"b",state:"done"}],oneResult=[{id:"job-1",status:"saved"}];
 let r=calc({report:base,batchJobs:oneJob,results:oneResult,reportPersistenceOk:true});
 assert.equal(r.integrityStatus,"cohérent","Une tâche liée à deux sources ne doit compter qu'une fois");
 assert.equal(r.manifestTaskIds.size,1);
 r=calc({report:{input:{extracted:2,queueItems:1},manifest:[]},reportPersistenceOk:true});
 assert.equal(r.manifestMissing,true,"Un manifeste absent doit être signalé");
 assert.equal(r.integrityStatus,"à vérifier");
 r=calc({report:{input:{extracted:3,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"},{id:"source-b",queueItemId:"job-1"}]},batchJobs:oneJob,results:oneResult,reportPersistenceOk:true});
 assert.equal(r.manifestMismatch,true,"Un manifeste incomplet doit être signalé");
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"}]},batchJobs:oneJob,results:[...oneResult,{id:"orphan-result",status:"saved"}],reportPersistenceOk:true});
 assert.deepEqual(Array.from(r.unlinkedResultTasks),["orphan-result"]);
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"}]},batchJobs:[...oneJob,{id:"orphan-job"}],results:oneResult,reportPersistenceOk:true});
 assert.deepEqual(Array.from(r.unlinkedStoredTasks),["orphan-job"]);
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"missing-job"}]},batchJobs:[],results:[],reportPersistenceOk:true});
 assert.deepEqual(Array.from(r.unaccountedManifestTasks),["missing-job"]);
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"}]},batchJobs:oneJob,results:[...oneResult,{id:"job-1",status:"mystery"}],reportPersistenceOk:true});
 assert.equal(r.duplicateResultIds,1);
 assert.equal(r.unknownResultStatuses,1);
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"}]},batchJobs:[{id:"job-1",state:"processing",imported:false}],results:[],reportPersistenceOk:true});
 assert.equal(r.integrityStatus,"cohérent","Un travail interrompu conservé et référencé doit rester traçable, sans être transformé en erreur");
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"}]},batchJobs:oneJob,results:oneResult,reportPersistenceOk:false});
 assert.equal(r.integrityStatus,"à vérifier","Un échec de sauvegarde doit bloquer la cohérence");
 r=calc({report:{manifest:[],results:[{id:"legacy",status:"saved"}]},batchJobs:[],results:[{id:"legacy",status:"saved"}],reportPersistenceOk:true});
 assert.equal(r.integrityStatus,"à vérifier","Un ancien rapport sans manifeste ne doit pas être certifié");
 r=calc({report:{input:{extracted:1,queueItems:1},manifest:[{id:"source-a",queueItemId:"job-1"}]},batchJobs:oneJob,results:[{status:"saved"}],reportPersistenceOk:true});
 assert.equal(r.invalidResultIds,1,"Un résultat sans identifiant doit être détecté");
});

check("V10.152 — diagnostic prudent des lots ZIP interrompus", () => {
  const start=app.indexOf("function findBatchImportReport("),end=app.indexOf("\nasync function recoverStagingBatch",start);
  assert.ok(start>=0&&end>start,"Le diagnostic groupé des préparations ZIP est absent");
  const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.summarizeStagingBatchRecovery=summarizeStagingBatchRecovery;globalThis.findBatchImportReport=findBatchImportReport;",context);
  const summarize=context.summarizeStagingBatchRecovery;
  const jobs=[{id:"task-1",batchId:"batch-a",preparationOnly:true,activationState:"staging",sourceIds:["src-1"]}];
  const incomplete=summarize(jobs,{batchId:"batch-a",input:{extracted:2,queueItems:1},manifest:[{id:"src-1",queueItemIds:["task-1"]}]})[0];
  assert.equal(incomplete.structurallyRecoverable,false,"Un manifeste incomplet ne doit pas être considéré récupérable");
  const complete=summarize(jobs,{batchId:"batch-a",input:{extracted:1,queueItems:1},manifest:[{id:"src-1",queueItemIds:["task-1"]}]})[0];
  assert.equal(complete.structurallyRecoverable,true,"Un manifeste et ses associations cohérents doivent être identifiés");
  assert.equal(complete.activationAllowed,false,"Le diagnostic ne doit jamais activer seul un lot interrompu");
  assert.match(app,/activationAllowed:false/,"Le contrôle ne doit pas autoriser une activation implicite");
  assert.match(css,/\.batch-preview\{max-height:160px/,"La liste d'import n'est pas suffisamment compacte sur mobile");
  assert.match(html,/version 10\.183/,"Version visible non actualisée");
  assert.match(sw,/wukong-shell-v10-184/,"Cache PWA non renouvelé");
});

check("V10.153 — récupération groupée des lots ZIP sans activation partielle", () => {
 const start=app.indexOf("function findBatchImportReport("),end=app.indexOf("\nasync function recoverStagingBatch",start);
 assert.ok(start>=0&&end>start,"Les helpers de récupération groupée sont absents");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.findBatchImportReport=findBatchImportReport;globalThis.summarizeStagingBatchRecovery=summarizeStagingBatchRecovery;",context);
 const summarize=context.summarizeStagingBatchRecovery,find=context.findBatchImportReport;
 const jobs=[{id:"task-1",batchId:"batch-a",preparationOnly:true,activationState:"staging",sourceIds:["src-1"]}];
 const report={batchId:"batch-a",input:{extracted:1,queueItems:1},manifest:[{id:"src-1",kind:"video",status:"associated",queueItemIds:["task-1"]}]};
 const found=find("batch-a",[{batchId:"batch-b"},report]);assert.equal(found.batchId,"batch-a","Le bilan doit être retrouvé dans l’historique même s’il n’est pas le dernier");
 const good=summarize(jobs,[{batchId:"batch-b"},report])[0];assert.equal(good.structurallyRecoverable,true,"Un manifeste complet et associé doit pouvoir être préparé à la récupération");assert.equal(good.activationAllowed,false,"Le diagnostic seul ne doit jamais activer le lot");
 const missing=summarize(jobs,[])[0];assert.equal(missing.structurallyRecoverable,false,"Un lot sans bilan ne doit pas être activé");
 const broken=summarize(jobs,[{...report,input:{extracted:2,queueItems:1}}])[0];assert.equal(broken.structurallyRecoverable,false,"Un manifeste incomplet doit bloquer la reprise");
 const unassigned=summarize(jobs,[{...report,input:{extracted:2,queueItems:1},manifest:[...report.manifest,{id:"src-text",kind:"descriptif",status:"unassigned"}]}])[0];assert.equal(unassigned.structurallyRecoverable,true,"Un descriptif facultatif non associé doit rester explicitement comptabilisé sans bloquer une reprise autrement complète");
 assert.match(app,/async function recoverStagingBatch/,"La procédure de contrôle/récupération manque");assert.match(app,/await loadChunkedFile\(meta\)/,"Les médias doivent être relus depuis IndexedDB avant activation");assert.match(app,/await saveJobsAtomically\(activated\)/,"L’activation doit être atomique");assert.match(app,/data-recover-staging-batch/,"Le bouton de récupération groupée manque");
 assert.match(html,/version 10\.183/,"Version visible non actualisée");assert.match(sw,/wukong-shell-v10-184/,"Cache PWA non renouvelé");
});

check("V10.154 — le précontrôle bloque les écarts de comptage avant réanalyse", () => {
 const readinessStart=app.indexOf("function calculateBatchReanalysisReadiness("),readinessEnd=app.indexOf("\nfunction batchReanalysisSignature(",readinessStart);
 const readinessSource=app.slice(readinessStart,readinessEnd),readinessContext={};
 vm.runInNewContext(readinessSource+";globalThis.calculateBatchReanalysisReadiness=calculateBatchReanalysisReadiness;",readinessContext);
 const calc=readinessContext.calculateBatchReanalysisReadiness,good={candidateCount:4,keyAvailable:true,databaseAvailable:true,missingJobs:0,unreadablePdfs:0,storageWritable:true,freeBytes:20*1024*1024,reconciliationOk:true};
 assert.equal(calc(good).ready,true,"Un lot dont le manifeste et les compteurs concordent doit pouvoir être réanalysé");
 assert.equal(calc({...good,reconciliationOk:false,reconciliationDetail:"378 tâches détectées pour 377 attendues"}).ready,false,"Un écart de comptage doit bloquer toute réanalyse");
 const integrityStart=app.indexOf("function calculateBatchIntegrity("),integrityEnd=app.indexOf("\nasync function reconcileLastBatchImport",integrityStart);
 const integrityContext={};vm.runInNewContext(app.slice(integrityStart,integrityEnd)+";globalThis.calculateBatchIntegrity=calculateBatchIntegrity;",integrityContext);
 const report={input:{extracted:377,queueItems:377},manifest:Array.from({length:377},(_,i)=>({id:"src-"+i,queueItemIds:["task-"+i]}))};
 const balanced=Array.from({length:377},(_,i)=>({id:"task-"+i}));
 const mismatch=[...balanced,{id:"task-extra"}];
 const goodIntegrity=integrityContext.calculateBatchIntegrity({report,batchJobs:balanced,results:[],reportPersistenceOk:true});
 const badIntegrity=integrityContext.calculateBatchIntegrity({report,batchJobs:mismatch,results:[],reportPersistenceOk:true});
 assert.equal(goodIntegrity.integrityStatus,"cohérent","377 tâches correctement reliées doivent être cohérentes");
 assert.equal(badIntegrity.integrityStatus,"à vérifier","Une 378e tâche non reliée doit être détectée");
 assert.match(app,/calculateBatchIntegrity\(\{report:batchReport,batchJobs,results:/,"Le précontrôle doit comparer le manifeste, les résultats et les tâches stockées");
 assert.match(app,/candidateBatchIds\.length!==1/,"Les files de plusieurs lots ne doivent pas être mélangées");
 assert.match(html,/version 10\.183/,"Version visible non actualisée");
 assert.match(sw,/wukong-shell-v10-184/,"Cache PWA non renouvelé");
});


check("V10.158 — diagnostic des erreurs Gemini et masquage des clés API",()=>{
 const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nasync function exportBatchStructureDiagnostic",start);
 assert.ok(start>=0&&end>start,"Le générateur de diagnostic manque");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.buildBatchDiagnosticExport=buildBatchDiagnosticExport;",context);
 const secret="AIza"+"A".repeat(35);
 const result=context.buildBatchDiagnosticExport({batchId:"quota-test",jobs:[
  {id:"q1",batchId:"quota-test",sourceIds:["s1"],geminiAnalysisStatus:"error",geminiAnalysisError:"HTTP 429 apiKey="+secret,lastError:"échec import",pdfError:"PDF scanné"}
 ]});
 assert.equal(result.counts.geminiErrors,1);
 assert.equal(result.counts.geminiQuotaErrors,1);
 assert.equal(result.tasks[0].quotaLimited,true);
 assert.match(result.tasks[0].errors.gemini,/429/);
 assert.doesNotMatch(JSON.stringify(result),new RegExp(secret));
 assert.match(result.tasks[0].errors.gemini,/CLÉ API MASQUÉE|MASQUÉ/);
 const associations=context.buildBatchDiagnosticExport({batchId:"association-test",jobs:[{id:"a1",batchId:"association-test",pdfAmbiguous:false,textAmbiguous:true,textMatchMethod:"plusieurs noms proches",textMatchScore:.81,pdfNeedsConfirmation:false,textNeedsConfirmation:true,textCandidates:[{name:"notes-a.txt",size:10,sourceId:"src-t"}],pdf:{name:"combat.pdf",type:"application/pdf",size:20}}]});
 assert.equal(associations.counts.ambiguousTextTasks,1);
 assert.equal(associations.counts.ambiguousPdfTasks,0);
 assert.equal(associations.tasks[0].association.textAmbiguous,true);
 assert.equal(associations.tasks[0].association.textMatchMethod,"plusieurs noms proches");
 assert.equal(associations.tasks[0].association.textCandidates[0].name,"notes-a.txt");
 assert.equal(associations.tasks[0].media.some(item=>item.name==="combat.pdf"),true);
});

check("V10.157 — classification ZIP exclusive malgré les types MIME incohérents",()=>{
 const start=app.indexOf("function classifyBatchImportFile("),end=app.indexOf("\nasync function prepareBatch(",start);
 assert.ok(start>=0&&end>start,"Le classificateur ZIP manque");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.classifyBatchImportFile=classifyBatchImportFile;",context);
 const classify=context.classifyBatchImportFile;
 const cases=[
  [{name:"combat.mp4",type:"application/pdf"},"video"],
  [{name:"SOMMAIRE.pdf",type:"video/mp4"},"pdf"],
  [{name:"notes.txt",type:"application/pdf"},"text"],
  [{name:"sans-extension",type:"application/pdf"},"pdf"],
  [{name:"clip-inconnu",type:"video/webm"},"video"]
 ];
 for(const [file,expected] of cases)assert.equal(classify(file),expected,file.name+" doit être classé "+expected);
 const files=[{name:"combat.mp4",type:"application/pdf"},{name:"SOMMAIRE.pdf",type:"video/mp4"},{name:"fiche.pdf",type:"application/pdf"},{name:"demo.mp4",type:"video/mp4"}];
 const roles=files.map(classify);
 assert.equal(roles.filter(role=>["video","pdf","text"].includes(role)).length,files.length,"Chaque fichier pris en charge doit appartenir à une seule catégorie");
 assert.equal(roles.filter(role=>role==="video").length,2);
 assert.equal(roles.filter(role=>role==="pdf").length,2);
 assert.equal(roles.filter(role=>role==="text").length,0);
 assert.match(app,/fileKinds=new Map\(unique\.map\(file=>\[file,classifyBatchImportFile\(file\)\]\)\)/,"La préparation doit utiliser une classification unique par source");
});

check("V10.156 — diagnostic structurel ciblé des lots sans export de médias",()=>{
 const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nasync function exportBatchStructureDiagnostic",start);
 assert.ok(start>=0&&end>start,"Le générateur de diagnostic ciblé manque");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.buildBatchDiagnosticExport=buildBatchDiagnosticExport;",context);
 const build=context.buildBatchDiagnosticExport;
 const jobs=[{id:"task-1",batchId:"lot-377",kind:"video",state:"pending",sourceIds:["src-a","src-b"],video:{name:"combat.mp4",type:"video/mp4",size:100,fingerprint:"fp-video",blob:{secret:"must-not-export"}},pdf:{name:"combat.pdf",type:"application/pdf",size:20,fingerprint:"fp-pdf"},batchInputCounts:{extracted:377,queueItems:377}},{id:"task-2",batchId:"lot-377",kind:"orphan-pdf",state:"pending",sourceIds:["src-a"],pdf:{name:"SOMMAIRE.pdf",type:"application/pdf",size:10,fingerprint:"fp-pdf"}}];
 const report={batchId:"lot-377",input:{extracted:377,queueItems:377},manifest:[{id:"src-a",name:"combat.mp4",queueItemIds:["task-1","task-2"]}]};
 const result=build({batchId:"lot-377",jobs,report,generatedAt:"2026-12-29T00:00:00.000Z"});
 assert.equal(result.counts.tasks,2);assert.equal(result.counts.expectedTasks,377);assert.equal(result.counts.taskCountDelta,-375);
 assert.deepEqual(Array.from(result.sourceTaskFrequency.find(item=>item.sourceId==="src-a").taskIds),["task-1","task-2"]);
 assert.equal(result.sharedSourceTaskGroups.length,1,"Les sources partagées doivent être signalées sans fusion");
 assert.equal(result.repeatedMediaFingerprints.length,1,"Les empreintes répétées doivent être signalées");
 const serialized=JSON.stringify(result);
 assert.doesNotMatch(serialized,/must-not-export|secret/i,"Aucun contenu interne de média ne doit être exporté");assert.equal(result.tasks.some(task=>task.media.some(media=>Object.hasOwn(media,"blob"))),false,"Aucun champ Blob ne doit être exporté");
 assert.equal(result.privacy.containsMediaBytes,false);assert.equal(result.privacy.readOnly,true);
 assert.match(app,/data-export-batch-structure/,"Le bouton d’export ciblé est absent");
 assert.match(app,/exportBatchStructureDiagnostic\(structureExport\.dataset\.exportBatchStructure\)/,"Le bouton n’est pas relié à son action");
 assert.match(html,/version 10\.183/);assert.match(sw,/wukong-shell-v10-184/);
});

check("V10.156 — reconstruction prudente des bilans de files actives",()=>{assert.match(app,/findPendingJobsMissingReports/);assert.match(app,/data-rebuild-pending-batch-report/);assert.match(app,/jobs.length!==Number\(base.queueItems\)/);assert.match(app,/sources.size!==Number\(base.extracted\)/);assert.match(app,/identityNeedsReview:true/);assert.match(app,/sourceIdentityNeedsReview:true/);assert.match(app,/Source locale à identifier/);assert.match(app,/recoveryKind:\x27pending-queue-markers\x27/);assert.match(html,/version 10\.183/);assert.match(sw,/wukong-shell-v10-184/);});

check("V10.161 — arrêt immédiat de la file Gemini sur quota",()=>{
 assert.match(app,/if\(response\.status===429\)throw error/,"Un quota HTTP 429 ne doit pas être retenté");
 assert.match(app,/Gemini HTTP 429\/.test\(String\(error\?\.message\|\|\"\"\)\)/,"Le gestionnaire doit propager immédiatement les erreurs 429");
 assert.match(app,/quotaLimited=true;batchAnalysisPauseRequested=true/,"La file doit se mettre en pause après un quota");
 assert.match(app,/if\(quotaLimited\)break/,"Aucun PDF suivant ne doit être envoyé après un quota");
 assert.match(app,/quota Gemini atteint \(HTTP 429\)/,"Le message de pause quota doit être explicite");
});

check("V10.156 — les sources reconstruites non identifiées bloquent Gemini",()=>{
 const start=app.indexOf("function hasUnverifiedBatchSourceIdentity("),end=app.indexOf("\nfunction calculateBatchReanalysisReadiness(",start);
 assert.ok(start>=0&&end>start,"Le garde-fou d’identité des sources manque");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.hasUnverifiedBatchSourceIdentity=hasUnverifiedBatchSourceIdentity;",context);
 const has=context.hasUnverifiedBatchSourceIdentity;
 assert.equal(has({sourceIdentityNeedsReview:true,manifest:[]}),true,"Un bilan reconstruit doit rester bloqué");
 assert.equal(has({manifest:[{identityNeedsReview:true}]}),true,"Une source à identifier doit bloquer");
 assert.equal(has({manifest:[{status:"needs-review"}]}),true,"Une source en validation doit bloquer");
 assert.equal(has({manifest:[{kind:"source-non-identifiee"}]}),true,"Une source anonyme doit bloquer");
 assert.equal(has({manifest:[{name:"fiche.pdf",status:"associated",kind:"pdf"}]}),false,"Un manifeste identifié ne doit pas être bloqué par ce garde-fou");
 assert.match(app,/else if\(hasUnverifiedBatchSourceIdentity\(batchReport\)\)/,"Le précontrôle doit appliquer le garde-fou avant toute sauvegarde/réanalyse");
});


check("V10.159 — le manifeste doit contenir des identifiants source non vides et uniques",()=>{
 const start=app.indexOf("function calculateBatchIntegrity("),end=app.indexOf("\nasync function reconcileLastBatchImport",start);
 assert.ok(start>=0&&end>start,"Le contrôle d’intégrité du lot manque");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.calculateBatchIntegrity=calculateBatchIntegrity;",context);
 const calculate=context.calculateBatchIntegrity;
 const base={input:{extracted:2,queueItems:1},manifest:[{id:"source-a",queueItemIds:["task-1"]},{id:"source-b",queueItemIds:[]} ]};
 const good=calculate({report:base,batchJobs:[{id:"task-1"}],results:[],reportPersistenceOk:true});
 assert.equal(good.integrityChecks.find(item=>item.key==="sources").ok,true);
 const duplicate=calculate({report:{...base,manifest:[{id:"source-a",queueItemIds:["task-1"]},{id:"source-a",queueItemIds:[]}]},batchJobs:[{id:"task-1"}],results:[],reportPersistenceOk:true});
 assert.equal(duplicate.duplicateManifestSourceIds,1);
 assert.equal(duplicate.integrityChecks.find(item=>item.key==="sources").ok,false,"Un identifiant source dupliqué doit bloquer");
 const missing=calculate({report:{...base,manifest:[{id:"source-a",queueItemIds:["task-1"]},{queueItemIds:[]}]},batchJobs:[{id:"task-1"}],results:[],reportPersistenceOk:true});
 assert.equal(missing.invalidManifestSourceIds,1);
 assert.equal(missing.integrityChecks.find(item=>item.key==="sources").ok,false,"Un identifiant source absent doit bloquer");
 assert.equal(duplicate.integrityStatus,"à vérifier");assert.equal(missing.integrityStatus,"à vérifier");
 assert.match(html,/version 10\.183/);assert.match(sw,/wukong-shell-v10-184/);
});


check("V10.160 — diagnostic des ambiguïtés et candidats sans exporter les médias",()=>{
 const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nasync function exportBatchStructureDiagnostic",start);
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.buildBatchDiagnosticExport=buildBatchDiagnosticExport;",context);
 const result=context.buildBatchDiagnosticExport({batchId:"legacy",jobs:[{id:"task",batchId:"legacy",pdfAmbiguous:true,textAmbiguous:true,pdfCandidates:[{name:"a.pdf",size:10,sourceId:"s1"}],textCandidates:[{name:"a.txt",size:5,sourceId:"s2"}]}]});
 assert.equal(result.counts.ambiguousPdfTasks,1);assert.equal(result.counts.ambiguousTextTasks,1);
 assert.equal(result.counts.pdfCandidateFiles,1);assert.equal(result.counts.textCandidateFiles,1);
 assert.equal(result.tasks[0].association.pdfCandidates[0].name,"a.pdf");
 assert.equal(result.tasks[0].association.textCandidates[0].name,"a.txt");
 assert.equal(result.tasks.some(task=>task.media.some(media=>Object.hasOwn(media,"blob"))),false);assert.equal(result.privacy.containsMediaBytes,false);assert.equal(result.privacy.containsApiKeys,false);
 assert.match(html,/version 10\.183/);assert.match(sw,/wukong-shell-v10-184/);
});

check("V10.162 — détection réelle des quotas Gemini HTTP 429",()=>{
 const start=app.indexOf("function isGeminiQuotaError("),end=app.indexOf("\nasync function analyzeBatchPdfWithGemini(",start);
 assert.ok(start>=0&&end>start,"Le détecteur de quota doit être isolé et testable");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.isGeminiQuotaError=isGeminiQuotaError;",context);
 const detect=context.isGeminiQuotaError;
 assert.equal(detect("Gemini HTTP 429 : requête refusée"),true,"Un HTTP 429 doit être reconnu même sans le mot quota");
 assert.equal(detect("HTTP 429"),true,"Le code HTTP 429 doit être reconnu seul");
 assert.equal(detect("RESOURCE_EXHAUSTED"),true,"Le code de quota Google doit être reconnu");
 assert.equal(detect("quota exceeded"),true,"Un message de quota doit être reconnu");
 assert.equal(detect("NetworkError: Failed to fetch"),false,"Une panne réseau ne doit pas être confondue avec un quota");
 assert.match(app,/if\(isGeminiQuotaError\(q\.geminiAnalysisError\)\)/,"La file doit utiliser le détecteur testé");
 assert.match(html,/version 10\.183/);assert.match(sw,/wukong-shell-v10-184/);
});

check("V10.163 — diagnostic non destructif d’intégrité des médias de lot",()=>{
 const start=app.indexOf("function buildBatchStorageIntegrityDiagnostic("),end=app.indexOf("async function exportBatchStorageIntegrityDiagnostic(",start);
 assert.ok(start>=0&&end>start,"Le constructeur du diagnostic doit exister");
 const context={batchStem:name=>String(name||"").split(".").slice(0,-1).join(".").toLowerCase()};
 vm.runInNewContext(app.slice(start,end)+";globalThis.buildBatchStorageIntegrityDiagnostic=buildBatchStorageIntegrityDiagnostic;",context);
 const result=context.buildBatchStorageIntegrityDiagnostic({batchId:"lot-test",jobs:[
  {id:"job-1",sourceIds:[],video:{name:"Projection.mp4",size:10,jobId:"job-1",role:"video"},pdf:{name:"Projection.pdf",size:20,jobId:"job-1",role:"pdf"}},
  {id:"job-2",kind:"orphan-pdf",pdf:{name:"SOMMAIRE.pdf",size:5,jobId:"job-2",role:"pdf"}}
 ],checks:[
  {key:"job-1|video",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:10,actualBytes:10},
  {key:"job-1|pdf",status:"erreur",expectedChunks:1,actualChunks:0,expectedBytes:20,actualBytes:0},
  {key:"job-2|pdf",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:5,actualBytes:5}
 ]});
 assert.equal(result.counts.tasks,2);assert.equal(result.counts.media,3);
 assert.equal(result.counts.exactBaseNamePairs,1);assert.equal(result.counts.orphanPdfTasks,1);
 assert.equal(result.counts.failedMedia,1);assert.equal(result.counts.verifiedMedia,2);
 assert.equal(result.counts.allMediaVerified,false);assert.equal(result.counts.tasksWithoutSourceIds,2);
 assert.equal(result.privacy.readOnly,true);assert.equal(result.privacy.containsMediaBytes,false);
 assert.equal(result.media.some(item=>Object.hasOwn(item,"blob")),false);
 assert.match(app,/data-verify-batch-storage/);assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.165 — réconciliation des morceaux orphelins et références conflictuelles",()=>{
 const start=app.indexOf("function buildBatchStorageIntegrityDiagnostic("),end=app.indexOf("async function exportBatchStorageIntegrityDiagnostic(",start);
 assert.ok(start>=0&&end>start,"Le constructeur du diagnostic doit exister");
 const context={batchStem:name=>String(name||"").split(".").slice(0,-1).join(".").toLowerCase()};
 vm.runInNewContext(app.slice(start,end)+";globalThis.buildBatchStorageIntegrityDiagnostic=buildBatchStorageIntegrityDiagnostic;",context);
 const result=context.buildBatchStorageIntegrityDiagnostic({batchId:"lot-test",jobs:[{id:"job-1",sourceIds:["src-1"],video:{name:"Projection.mp4",size:10,jobId:"job-1",role:"video"},pdf:{name:"Projection.pdf",size:20,jobId:"job-1",role:"pdf"}},{id:"job-2",kind:"orphan-pdf",pdf:{name:"SOMMAIRE.pdf",size:5,jobId:"job-2",role:"pdf"}}],checks:[{key:"job-1|video",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:10,actualBytes:10},{key:"job-1|pdf",status:"erreur",expectedChunks:1,actualChunks:0,expectedBytes:20,actualBytes:0,metadataConflict:true,error:"Références incompatibles"},{key:"job-2|pdf",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:5,actualBytes:5}],unreferencedChunkGroups:[{key:"job-1|old-pdf",chunkCount:2,bytes:15}],unverifiableMetadata:[{taskId:"job-2",reason:"rôle absent"}]});
 assert.equal(result.counts.verifiedMedia,2);assert.equal(result.counts.failedMedia,1);
 assert.equal(result.counts.metadataConflictMedia,1);assert.equal(result.counts.unreferencedChunkGroups,1);
 assert.equal(result.counts.unreferencedChunkRecords,2);assert.equal(result.counts.unverifiableMetadata,1);
 assert.equal(result.counts.allMediaVerified,false);assert.equal(result.unreferencedChunkGroups[0].bytes,15);
 assert.equal(result.media.find(item=>item.storageRole==="pdf"&&item.storageJobId==="job-1").metadataConflict,true);
 assert.equal(result.privacy.readOnly,true);assert.equal(result.privacy.containsMediaBytes,false);
 assert.ok(app.includes("store.getAll()"));assert.ok(app.includes('version:"10.184"'));
 assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.174 — diagnostic accessible aussi aux lots déjà intégrés sans bilan",()=>{
 assert.match(app,/Résultats terminés à réconcilier/);
 assert.match(app,/recoverableBatches\.map\(item=>[\s\S]*?data-export-batch-structure/);
 assert.match(app,/recoverableBatches\.map\(item=>[\s\S]*?data-verify-batch-storage/);
 assert.match(app,/data-rebuild-import-report/);
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.165 — statut global du stockage exigeant la prise en compte des morceaux orphelins",()=>{
 const start=app.indexOf("function buildBatchStorageIntegrityDiagnostic("),end=app.indexOf("async function exportBatchStorageIntegrityDiagnostic(",start);
 const context={batchStem:name=>String(name||"").split(".").slice(0,-1).join(".").toLowerCase()};
 vm.runInNewContext(app.slice(start,end)+";globalThis.buildBatchStorageIntegrityDiagnostic=buildBatchStorageIntegrityDiagnostic;",context);
 const build=context.buildBatchStorageIntegrityDiagnostic;
 const job={id:"job-1",sourceIds:["src-1"],video:{name:"video.mp4",size:10,jobId:"job-1",role:"video"}};
 const healthy=build({batchId:"healthy",jobs:[job],checks:[{key:"job-1|video",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:10,actualBytes:10}]});
 assert.equal(healthy.counts.allMediaVerified,true);assert.equal(healthy.counts.storageFullyAccounted,true);
 const orphaned=build({batchId:"orphaned",jobs:[job],checks:[{key:"job-1|video",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:10,actualBytes:10}],unreferencedChunkGroups:[{key:"job-1|old-pdf",chunkCount:2,bytes:15}]});
 assert.equal(orphaned.counts.allMediaVerified,false);assert.equal(orphaned.counts.storageFullyAccounted,false);assert.equal(orphaned.counts.unreferencedChunkBytes,15);
 const duplicate=build({batchId:"duplicate",jobs:[job,{...job}],checks:[{key:"job-1|video",status:"ok",expectedChunks:1,actualChunks:1,expectedBytes:10,actualBytes:10}]});
 assert.equal(duplicate.counts.duplicateTaskIds,1);assert.equal(duplicate.counts.storageFullyAccounted,false);
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});


checkAsync("V10.174 — un ancien bilan d’historique ne masque pas les résultats récents",async()=>{
 const start=app.indexOf("async function findImportedJobsMissingReports("),end=app.indexOf("\nasync function rebuildImportedBatchReport",start);
 assert.ok(start>=0&&end>start,"La détection des marqueurs importés sans bilan doit exister");
 const context={
  allJobs:async()=>[
   {id:"job-1",batchId:"batch-a",imported:true,createdAt:1},
   {id:"job-2",batchId:"batch-a",imported:true,createdAt:2},
   {id:"job-3",batchId:"batch-a",imported:true,createdAt:3}
  ],
  loadLastBatchImportReport:()=>({batchId:"batch-a",results:[{id:"job-1"},{id:"job-2"}]}),
  loadBatchImportHistory:()=>[{batchId:"batch-a",results:[{id:"job-1"}]}]
 };
 vm.runInNewContext(app.slice(start,end)+"\nglobalThis.run=findImportedJobsMissingReports;",context);
 const missing=await context.run();
 assert.equal(missing.length,1,"Un seul lot doit être signalé");
 assert.deepEqual(Array.from(missing[0].jobs,item=>item.id),["job-3"],"L’ancien instantané ne doit pas faire réapparaître job-2 comme résultat manquant");
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});


check("V10.174 — historique illisible protégé contre l’écrasement",()=>{
 const start=app.indexOf("function mergeBatchReportEntries("),end=app.indexOf("function calculateBatchIntegrity(",start);
 assert.ok(start>=0&&end>start,"Fonctions de fusion et persistance des bilans introuvables");
 const source=app.slice(start,end),storage=new Map(),warnings=[];
 const corrupt='{"batchId":"lot-a","results":';
 const previousLast=JSON.stringify({batchId:"lot-b",results:[{id:"job-b"}]});
 storage.set("wukong-batch-import-history-v1",corrupt);
 storage.set("wukong-last-batch-import-report",previousLast);
 const context={localStorage:{getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)},loadBatchImportHistory:()=>[],console:{warn:(...args)=>warnings.push(args)}};
 vm.runInNewContext(source+"\nglobalThis.persistBatchImportReport=persistBatchImportReport;",context);
 const saved=context.persistBatchImportReport({batchId:"lot-a",results:[{id:"job-a"}]});
 assert.equal(saved,false,"Un historique illisible doit bloquer la sauvegarde");
 assert.equal(storage.get("wukong-batch-import-history-v1"),corrupt,"Le contenu historique corrompu doit rester intact pour récupération");
 assert.equal(storage.get("wukong-last-batch-import-report"),previousLast,"Le dernier bilan doit rester intact");
 assert.ok(warnings.length>0,"Le blocage doit être signalé");
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});


check("V10.174 — historique illisible visible dans le diagnostic sans écrasement",()=>{
 const start=app.indexOf("let batchImportHistoryReadIssue=null;"),end=app.indexOf("\nfunction validatePreparedBatchManifest",start);
 assert.ok(start>=0&&end>start,"Le lecteur d’historique doit exposer un état d’erreur contrôlable");
 const storage=new Map([["wukong-batch-import-history-v1",'{"broken":']]);
 const context={localStorage:{getItem:key=>storage.has(key)?storage.get(key):null}};
 vm.runInNewContext(app.slice(start,end)+";globalThis.loadBatchImportHistory=loadBatchImportHistory;globalThis.getIssue=()=>batchImportHistoryReadIssue;",context);
 assert.deepEqual(Array.from(context.loadBatchImportHistory()),[]);
 assert.match(context.getIssue(),/historique des imports est illisible/i);
 storage.set("wukong-batch-import-history-v1",'{"valid":true}');
 assert.deepEqual(Array.from(context.loadBatchImportHistory()),[]);
 assert.match(context.getIssue(),/format de l’historique des imports est invalide/i);
 storage.set("wukong-batch-import-history-v1",'[{"batchId":"ok"}]');
 assert.equal(context.loadBatchImportHistory().length,1);assert.equal(context.getIssue(),null);
 assert.match(app,/Historique des imports illisible/);assert.match(app,/historyUnreadable:Boolean\(historyIssue\)/);
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});


check("V10.174 — préserver un dernier bilan illisible",()=>{
 const start=app.indexOf("function loadLastBatchImportReport()"),end=app.indexOf("function loadBatchImportHistory()",start);
 assert.ok(start>=0&&end>start,"Lecteur du dernier bilan introuvable");
 const storage=new Map([["wukong-last-batch-import-report",'{"broken":']]);
 const context={localStorage:{getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)},console};
 const persistStart=app.indexOf("function mergeBatchReportEntries("),persistEnd=app.indexOf("function calculateBatchIntegrity(",persistStart);
 vm.runInNewContext(app.slice(start,end)+String.fromCharCode(10)+app.slice(persistStart,persistEnd)+String.fromCharCode(10)+"globalThis.read=loadLastBatchImportReport;globalThis.persist=persistBatchImportReport;globalThis.issue=()=>lastBatchImportReportReadIssue;",context);
 assert.equal(context.read(),null);assert.match(context.issue(),/dernier bilan d’import est illisible/i);
 const raw=storage.get("wukong-last-batch-import-report");
 assert.equal(context.persist({batchId:"new-batch",results:[],manifest:[]}),false,"Une sauvegarde ne doit pas écraser un dernier bilan corrompu");
 assert.equal(storage.get("wukong-last-batch-import-report"),raw,"Le contenu brut corrompu doit être restauré exactement");
 storage.set("wukong-last-batch-import-report",'{"batchId":"ok"}');
 assert.equal(context.read().batchId,"ok");assert.equal(context.issue(),null);
 storage.set("wukong-last-batch-import-report",'[]');
 assert.equal(context.read(),null);assert.match(context.issue(),/format invalide/i);
 assert.match(app,/Dernier bilan d’import illisible/);assert.ok(app.includes("lastReportUnreadable:Boolean(lastReportIssue)"));
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

checkAsync("V10.177 — une reconstruction sans provenance bloque explicitement la réanalyse",async()=>{
 const start=app.indexOf("async function rebuildImportedBatchReport("),end=app.indexOf("\nfunction findBatchImportReport(",start);
 assert.ok(start>=0&&end>start,"La reconstruction du bilan doit exister");
 const jobs=[{id:"legacy-a",batchId:"legacy",imported:true,sourceIds:[],video:{name:"Technique A.mp4"},createdAt:1},{id:"legacy-b",batchId:"legacy",imported:true,sourceIds:[null," "],pdf:{name:"Technique B.pdf"},createdAt:2}];
 let saved=null;
 const context={allJobs:async()=>jobs,loadBatchImportHistory:()=>[],loadLastBatchImportReport:()=>null,persistBatchImportReport:report=>(saved=report,true),toast:()=>{},reconcileLastBatchImport:async()=>{},renderImportDiagnostics:async()=>{}};
 vm.runInNewContext(app.slice(start,end)+";globalThis.run=rebuildImportedBatchReport;",context);
 await context.run("legacy");
 assert.equal(saved.sourceIdentityNeedsReview,true,"Une reconstruction sans sourceIds doit être explicitement marquée à vérifier");
 assert.equal(saved.sourceIdentityReview.missingTaskCount,2);
 assert.deepEqual(Array.from(saved.sourceIdentityReview.missingTaskIds),["legacy-a","legacy-b"]);
 assert.equal(saved.manifest.length,0,"Ne pas inventer de manifeste ni d'association source");
 assert.match(saved.sourceIdentityReview.reason,/ne peut pas être reconstitué/i);
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});


check("V10.182 — ignorer les identifiants source vides dans le diagnostic",()=>{
 const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nfunction buildBatchStorageIntegrityDiagnostic(",start);
 assert.ok(start>=0&&end>start,"Le constructeur du diagnostic structurel doit exister");
 const context={};
 vm.runInNewContext(app.slice(start,end)+";globalThis.build=buildBatchDiagnosticExport;",context);
 const result=context.build({batchId:"lot",jobs:[{id:"task-a",batchId:"lot",sourceIds:[null,undefined,"","  ","source-a"],video:{name:"A.mp4",size:10}},{id:"task-b",batchId:"lot",sourceIds:["source-b"],video:{name:"B.mp4",size:10}}]});
 assert.deepEqual(Array.from(result.tasks[0].sourceIds),["source-a"],"Les valeurs nulles et vides ne doivent pas devenir des identifiants");
 assert.equal(result.counts.sourceIds,2,"Le compte des sources doit ignorer les identifiants invalides");
 assert.equal(result.sourceTaskFrequency.length,2);
 assert.ok(!result.sourceTaskFrequency.some(item=>["null","undefined",""].includes(item.sourceId)));
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.178 — exposer les chemins ZIP encore présents dans les métadonnées locales",()=>{
 const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nfunction buildBatchStorageIntegrityDiagnostic(",start);
 assert.ok(start>=0&&end>start,"Le constructeur du diagnostic structurel doit exister");
 const context={};
 vm.runInNewContext(app.slice(start,end)+";globalThis.build=buildBatchDiagnosticExport;",context);
 const result=context.build({batchId:"lot",jobs:[{id:"legacy",batchId:"lot",imported:true,sourceIds:[],archiveName:"Archive.zip",video:{name:"Technique.mp4",size:10,webkitRelativePath:"Archive.zip/Combat/Technique.mp4"},pdfCandidates:[{name:"Technique.pdf",meta:{name:"Technique.pdf",size:5,webkitRelativePath:"Archive.zip/Combat/Technique.pdf"}}],textCandidates:[{name:"Technique.txt",meta:{name:"Technique.txt",size:3,webkitRelativePath:"Archive.zip/Combat/Technique.txt"}}],descriptorCandidates:[{name:"Technique.md",meta:{name:"Technique.md",size:4,webkitRelativePath:"Archive.zip/Combat/Technique.md"}}]}]});
 assert.equal(result.tasks[0].media.find(item=>item.role==="video").webkitRelativePath,"Archive.zip/Combat/Technique.mp4");
 assert.equal(result.tasks[0].association.archiveName,"Archive.zip");
 assert.equal(result.tasks[0].association.pdfCandidates[0].webkitRelativePath,"Archive.zip/Combat/Technique.pdf");
 assert.equal(result.tasks[0].association.sourcePathsAvailable,4,"Les chemins vidéo, PDF et descriptifs doivent être comptés");
 assert.ok(result.tasks[0].association.sourcePathEntries.some(item=>item.role==="textCandidates"&&item.relativePath==="Archive.zip/Combat/Technique.txt"));
 assert.ok(result.tasks[0].association.sourcePathEntries.some(item=>item.role==="descriptorCandidates"&&item.relativePath==="Archive.zip/Combat/Technique.md"));
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.182 — historique de réparation mal formé ignoré sans bloquer le diagnostic",()=>{const start=app.indexOf("function buildBatchDiagnosticExport("),end=app.indexOf("\nfunction buildBatchStorageIntegrityDiagnostic(",start);assert.ok(start>=0&&end>start);const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.build=buildBatchDiagnosticExport;",context);const result=context.build({batchId:"lot",jobs:[{id:"legacy",repairHistory:[null,{changes:{oldMeta:{webkitRelativePath:"invalide"}}},{changes:[{oldMeta:{name:"ancien.pdf",webkitRelativePath:"Archive/ancien.pdf"},newMeta:{name:"nouveau.pdf",webkitRelativePath:"Archive/nouveau.pdf"}}]}]}]});assert.equal(result.tasks[0].association.sourcePathsAvailable,2);assert.deepEqual(Array.from(result.tasks[0].association.sourcePathEntries,item=>item.relativePath),["Archive/ancien.pdf","Archive/nouveau.pdf"]);});

check("V10.177 — signaler les fiches importées dont la provenance source manque",async()=>{
 const start=app.indexOf("async function collectImportDiagnostics("),end=app.indexOf("async function exportOrphanedChunkGroup(",start);
 assert.ok(start>=0&&end>start,"Collecteur de diagnostic introuvable");
 const jobs=[
  {id:"imported-no-source",imported:true,sourceIds:[],video:{name:"Technique A.mp4",size:12},createdAt:3},
  {id:"imported-with-source",imported:true,sourceIds:["src-1"],video:{name:"Technique B.mp4",size:12},createdAt:2},
  {id:"pending-no-source",imported:false,sourceIds:[],video:{name:"Technique C.mp4",size:12},createdAt:1}
 ];
 const context={allJobs:async()=>jobs,summarizeImportChunks:async()=>new Map()};
 vm.runInNewContext(app.slice(start,end)+";globalThis.collect=collectImportDiagnostics;",context);
 const rows=await context.collect();
 assert.equal(rows[0].sourceIdsMissing,true,"Une fiche importée sans identifiant source doit être signalée");
 assert.equal(rows[0].sourceIdCount,0);
 assert.equal(rows[1].sourceIdsMissing,false,"Une fiche dont les sources sont connues ne doit pas être signalée");
 assert.equal(rows[1].sourceIdCount,1);
 assert.equal(rows[2].sourceIdsMissing,false,"Une tâche non importée n’est pas une fiche importée sans provenance");
 assert.match(app,/Provenance de fichiers manquante/);
 assert.match(app,/missingSourceIds/);
 assert.ok(app.includes('version:"10.184"'));assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

check("V10.182 — précontrôle des chemins PDF strictement exact, unique et sans écriture",()=>{
 const start=app.indexOf("function batchPathKey("),end=app.indexOf("\nfunction batchNameTokens(",start);
 assert.ok(start>=0&&end>start,"Fonctions de normalisation et précontrôle introuvables");
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.preview=buildExactPdfPathReconciliationPreview;",context);
 const jobs=[
  {id:"safe",video:{webkitRelativePath:"Archive/Combat/Technique.mp4"},pdfCandidates:[{role:"pdf-candidate-0",name:"Technique.pdf",meta:{webkitRelativePath:"Archive/Combat/Technique.pdf"}}]},
  {id:"shared-a",video:{webkitRelativePath:"Archive/Combat/Shared.mp4"},pdfCandidates:[{role:"pdf-candidate-0",name:"Shared.pdf",meta:{webkitRelativePath:"Archive/Combat/Shared.pdf"}}]},
  {id:"shared-b",video:{webkitRelativePath:"Archive/Combat/Shared.mp4"},pdfCandidates:[{role:"pdf-candidate-0",name:"Shared.pdf",meta:{webkitRelativePath:"Archive/Combat/Shared.pdf"}}]},
  {id:"missing",video:{name:"NoPath.mp4"},pdfCandidates:[{role:"pdf-candidate-0",name:"NoPath.pdf",meta:{name:"NoPath.pdf"}}]},
  {id:"wrong",video:{webkitRelativePath:"Archive/Combat/Wrong.mp4"},pdfCandidates:[{role:"pdf-candidate-0",name:"Elsewhere.pdf",meta:{webkitRelativePath:"Archive/Other/Elsewhere.pdf"}}]}
 ];
 const before=JSON.stringify(jobs),result=context.preview(jobs);
 assert.equal(result.readOnly,true);assert.equal(result.proposals.length,1);assert.equal(result.proposals[0].jobId,"safe");
 assert.equal(result.ambiguous.length,2,"Les PDF candidats partagés doivent rester ambigus");
 assert.equal(result.withoutPath,1);assert.equal(result.unmatched,1);
 assert.equal(JSON.stringify(jobs),before,"Le précontrôle ne doit modifier aucune tâche");
});

check("V10.184 — précontrôle élargi aux métadonnées PDF et historiques locaux",()=>{
 const start=app.indexOf("function batchPathKey("),end=app.indexOf("function batchNameTokens(",start);
 const context={};vm.runInNewContext(app.slice(start,end)+";globalThis.preview=buildExactPdfPathReconciliationPreview;",context);
 const jobs=[{id:"recovered",video:{webkitRelativePath:"ZIP/A/Recovered.mp4"},pdfCandidates:[],pdfs:[{name:"Recovered.pdf",size:40,sourceId:"pdf-1",webkitRelativePath:"ZIP/A/Recovered.pdf"}],cleanupMetas:[],repairHistory:[]},{id:"history",video:{webkitRelativePath:"ZIP/B/History.mp4"},pdfCandidates:[],cleanupMetas:[],repairHistory:[{changes:[{oldMeta:{name:"History.pdf",size:20,sourceId:"history-pdf",webkitRelativePath:"ZIP/B/History.pdf"}}]}]},{id:"duplicate-source",video:{webkitRelativePath:"ZIP/C/Duplicate.mp4"},pdf:{name:"Duplicate.pdf",size:10,sourceId:"same-pdf",webkitRelativePath:"ZIP/C/Duplicate.pdf"},pdfCandidates:[{name:"Duplicate.pdf",meta:{name:"Duplicate.pdf",size:10,sourceId:"same-pdf",webkitRelativePath:"ZIP/C/Duplicate.pdf"}}]}];
 const before=JSON.stringify(jobs),result=context.preview(jobs);
 assert.equal(result.proposals.length,3,"Les chemins issus de pdfs, repairHistory et des références répétées doivent être récupérés sans double comptage");
 assert.deepEqual(Array.from(result.proposals,x=>x.role).sort(),["pdf","pdfs","repair-old"].sort());
 assert.equal(JSON.stringify(jobs),before,"Le précontrôle élargi ne doit rien modifier");
});


check("V10.184 — intégrité du stockage inclut les métadonnées de nettoyage et de réparation",()=>{
 const start=app.indexOf("function buildBatchStorageIntegrityDiagnostic("),end=app.indexOf("async function exportBatchStorageIntegrityDiagnostic(",start);
 assert.ok(start>=0&&end>start,"Le constructeur du diagnostic de stockage doit exister");
 const context={batchStem:name=>String(name||"").split(".").slice(0,-1).join(".").toLowerCase()};
 vm.runInNewContext(app.slice(start,end)+";globalThis.build=buildBatchStorageIntegrityDiagnostic;",context);
 const job={id:"job-1",video:{name:"Combat.mp4",size:10,jobId:"job-1",role:"video"},pdf:{name:"Combat.pdf",size:20,jobId:"job-1",role:"pdf"},cleanupMetas:[{name:"Ancien.pdf",size:15,jobId:"job-1",role:"old-pdf"}],repairHistory:[{changes:[{oldMeta:{name:"Avant.pdf",size:12,jobId:"job-1",role:"before-pdf"},newMeta:{name:"Après.pdf",size:13,jobId:"job-1",role:"after-pdf"}}]}]};
 const result=context.build({batchId:"lot",jobs:[job],checks:[{key:"job-1|video",status:"ok"},{key:"job-1|pdf",status:"ok"},{key:"job-1|old-pdf",status:"ok"},{key:"job-1|before-pdf",status:"ok"},{key:"job-1|after-pdf",status:"erreur"}]});
 assert.equal(result.counts.media,5,"Les références courantes, de nettoyage et de réparation doivent toutes être examinées");
 assert.equal(result.counts.verifiedMedia,4);assert.equal(result.counts.failedMedia,1);
 assert.ok(result.media.some(item=>item.role==="cleanupMetas"));
 assert.ok(result.media.some(item=>item.role==="repair-old"));
 assert.ok(result.media.some(item=>item.role==="repair-new"));
 assert.equal(result.privacy.readOnly,true);assert.equal(result.privacy.containsMediaBytes,false);
 assert.match(app,/Array\.isArray\(job\.cleanupMetas\)/);assert.match(app,/Array\.isArray\(job\.repairHistory\)/);
 assert.ok(html.includes("version 10.184"));assert.ok(sw.includes("wukong-shell-v10-184"));
});

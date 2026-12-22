const H={"content-type":"application/json; charset=utf-8"};
const LIMIT=90*1024*1024;
function out(data,status,headers){return new Response(JSON.stringify(data),{status:status||200,headers:Object.assign({},H,headers||{})});}
function cors(origin,env){const allowed=env.APP_ORIGIN||"https://maxence786-png.github.io";if(origin&&origin!==allowed)return null;return {"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, Content-Type","Vary":"Origin"};}
async function upload(file,env){const f=new FormData();f.append("purpose","user_data");f.append("file",file,file.name);const r=await fetch("https://api.meta.ai/v1/files",{method:"POST",headers:{Authorization:"Bearer "+env.META_API_KEY},body:f});const b=await r.json();if(!r.ok||!b.id)throw Error("Meta upload "+r.status+" "+JSON.stringify(b.error||b));return b.id;}
async function remove(id,env){if(!id)return;try{await fetch("https://api.meta.ai/v1/files/"+encodeURIComponent(id),{method:"DELETE",headers:{Authorization:"Bearer "+env.META_API_KEY}});}catch(e){}}
function outputText(b){let a=[];(b.output||[]).forEach(function(x){if(x.type==="message")(x.content||[]).forEach(function(c){if(c.type==="output_text"&&c.text)a.push(c.text);});});return a.join("\n").trim();}
function parseJSON(s){s=s.replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"").trim();let i=s.indexOf("{"),j=s.lastIndexOf("}");if(i<0||j<=i)throw Error("Réponse Muse sans JSON");return JSON.parse(s.slice(i,j+1));}
export default {async fetch(req,env){
 const origin=req.headers.get("Origin")||"",ch=cors(origin,env);if(!ch)return out({error:"Origine non autorisée"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:ch});
 if(req.method!=="POST")return out({error:"Méthode non autorisée"},405,ch);
 if(!env.META_API_KEY||!env.MUSE_ACCESS_TOKEN)return out({error:"Secrets serveur manquants"},503,ch);
 if(req.headers.get("Authorization")!=="Bearer "+env.MUSE_ACCESS_TOKEN)return out({error:"Code d’accès invalide"},401,ch);
 if(Number(req.headers.get("Content-Length")||0)>LIMIT)return out({error:"Requête supérieure à 90 Mo"},413,ch);
 let form;try{form=await req.formData();}catch(e){return out({error:"Formulaire multipart invalide"},400,ch);}
 const video=form.get("video"),pdf=form.get("pdf"),desc=form.get("descriptor");
 if(!(video instanceof File)||!/\.mp4$/i.test(video.name))return out({error:"Fichier MP4 obligatoire"},400,ch);
 if(video.size>LIMIT||(pdf instanceof File&&pdf.size>LIMIT))return out({error:"Fichier supérieur à 90 Mo"},413,ch);
 let vid="",pid="";
 try{
  vid=await upload(video,env);if(pdf instanceof File)pid=await upload(pdf,env);
  const notes=desc instanceof File?(await desc.text()).slice(0,25000):"";
  const prompt="Analyse cette vidéo de kung-fu et le PDF associé pour produire une fiche technique fiable en français. Décris uniquement les mouvements visibles : positions, déplacements, saisies, contrôles, déséquilibres, projections, clés, frappes, transitions et ordre. Utilise le PDF pour compléter les explications, étapes et objectifs, mais distingue les informations documentaires des observations visuelles. Ignore hashtags, publicité et récit hors sujet. N’invente jamais nom chinois, pinyin, technique, étapes masquées ou détails non visibles. Signale les incertitudes et les éléments hors champ. Retourne uniquement un JSON avec les clés name, category, difficulty, description, steps, objectives, technicalCues, commonMistakes, equipment, chinese, pinyin, confidence, uncertainties, timestamps, sourceNotes, visualObservations, pdfInformation. Les étapes, objectifs, points techniques, erreurs, matériel, incertitudes et timestamps sont des tableaux. Laisse vide toute donnée inconnue. Descriptif joint : "+notes;
  const content=[{type:"input_text",text:prompt},{type:"input_file",file_id:vid}];if(pid)content.push({type:"input_file",file_id:pid});
  const r=await fetch("https://api.meta.ai/v1/responses",{method:"POST",headers:{Authorization:"Bearer "+env.META_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({model:"muse-spark-1.3",input:[{type:"message",role:"user",content:content}],max_output_tokens:5000})});
  const b=await r.json();if(!r.ok)throw Error("Muse API "+r.status+" "+JSON.stringify(b.error||b));
  const d=parseJSON(outputText(b));const keys=["name","category","difficulty","description","steps","objectives","technicalCues","commonMistakes","equipment","chinese","pinyin","confidence","uncertainties","timestamps","sourceNotes","visualObservations","pdfInformation"],t={};
  keys.forEach(function(k){t[k]=d[k]===undefined?(["steps","objectives","technicalCues","commonMistakes","equipment","uncertainties","timestamps"].indexOf(k)>=0?[]:""):d[k];});
  return out({technique:t,model:b.model||"muse-spark-1.3",usage:b.usage||null},200,ch);
 }catch(e){return out({error:e.message||"Erreur Muse"},502,ch);}
 finally{await Promise.all([remove(vid,env),remove(pid,env)]);}
}};

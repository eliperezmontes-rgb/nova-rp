import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status=200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type":"application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ok:false,error:"Method not allowed"},405);

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const GUILD_ID = Deno.env.get("DISCORD_GUILD_ID") || "1522648714232070266";
  const REQUIRED_ROLE_ID = "1522648714248982775";
  if (!GUILD_ID || !SERVICE_ROLE_KEY) return json({ok:false,error:"Faltan secretos de configuración del servidor."},500);

  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i,"");
  if (!jwt) return json({ok:false,error:"Sesión de NOVA RP no válida."},401);

  // Validate the Supabase session; the browser cannot forge a valid user session.
  const authClient = createClient(SUPABASE_URL, ANON_KEY, { global:{headers:{Authorization:`Bearer ${jwt}`}} });
  const { data:{user}, error:userError } = await authClient.auth.getUser();
  if (userError || !user) return json({ok:false,error:"Inicia sesión con Discord."},401);

  const body = await req.json().catch(()=>({}));
  const discordToken = body.discord_access_token;
  if (typeof discordToken !== "string" || !discordToken) return json({ok:false,error:"Falta la autorización de Discord. Vuelve a iniciar sesión."},401);

  // Verify role with Discord's own API on every privileged request.
  const discordResponse = await fetch(`https://discord.com/api/v10/users/@me/guilds/${GUILD_ID}/member`, {
    headers:{ Authorization:`Bearer ${discordToken}` }
  });
  if (!discordResponse.ok) return json({ok:false,error:"No se pudo verificar tu pertenencia al Discord de NOVA RP. Cierra sesión y vuelve a entrar."},403);
  const member = await discordResponse.json();
  const isAdmin = Array.isArray(member.roles) && member.roles.includes(REQUIRED_ROLE_ID);
  if (body.action === "check") return json({ok:true,is_admin:isAdmin});
  if (!isAdmin) return json({ok:false,error:"No tienes el rol necesario para administrar NOVA RP."},403);

  // Service role is kept only in the Edge Function environment, never in frontend files.
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const categories = ["Normativas","Facciones","Procedimientos","Manuales","Comunicados"];
  const action = body.action;

  if (action === "list") {
    const {data,error}=await db.from("documents").select("*").order("created_at",{ascending:false});
    if(error)return json({ok:false,error:error.message},400);
    return json({ok:true,documents:data});
  }
  if (action === "create" || action === "update") {
    const title=String(body.title||"").trim(), content=String(body.content||"").trim(), category=String(body.category||"");
    if(!title||title.length>140||!content||content.length>30000||!categories.includes(category)) return json({ok:false,error:"Revisa título, contenido y categoría."},400);
    const record={title,content,category,published:body.published===true};
    const query=action==="create" ? await db.from("documents").insert(record) : await db.from("documents").update(record).eq("id",body.id);
    if(query.error)return json({ok:false,error:query.error.message},400);
    return json({ok:true});
  }
  if (action === "delete") {
    if (!Number.isInteger(Number(body.id))) return json({ok:false,error:"ID de documento no válido."},400);
    const {error}=await db.from("documents").delete().eq("id",Number(body.id));
    if(error)return json({ok:false,error:error.message},400);
    return json({ok:true});
  }
  return json({ok:false,error:"Acción desconocida."},400);
});

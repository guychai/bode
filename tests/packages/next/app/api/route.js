export const dynamic="force-dynamic";export async function GET(r){return Response.json({u:new URL(r.url).pathname})}

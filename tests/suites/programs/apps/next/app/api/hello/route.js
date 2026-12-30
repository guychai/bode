export const dynamic = 'force-dynamic';
export async function GET(request) { return Response.json({ q: new URL(request.url).searchParams.get('q') }, { headers: { 'x-a': 'b' } }); }
export async function POST(request) { return new Response((await request.text()).toUpperCase(), { status: 201 }); }

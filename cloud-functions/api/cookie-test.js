// Direct EdgeOne Node Cloud Function test: does EdgeOne preserve 2 Set-Cookie headers?
export function onRequest() {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  headers.append("Set-Cookie", "eo_direct_a=one; Path=/; HttpOnly; SameSite=Lax; Secure");
  headers.append("Set-Cookie", "eo_direct_b=two; Path=/; HttpOnly; SameSite=Lax; Secure");
  const countInNode = typeof headers.getSetCookie === "function" ? headers.getSetCookie().length : -1;
  return new Response(
    JSON.stringify({ nodeVersion: process.version, countInNode }),
    { status: 200, headers },
  );
}

export default onRequest;

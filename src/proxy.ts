import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic check only: sends visitors without a session cookie to the
 * sign-in page. Every page and server action still verifies the session and
 * permissions on the server.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has("termly_session")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // The health check is public (it reveals no data) so uptime monitors can reach it.
  // The privacy notice is public, so parents can read it before signing in.
  // The app's install files (manifest, icons, service worker, offline page) hold no school data.
  matcher: ["/((?!login|privacy|api/health|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|manifest.webmanifest|sw.js|offline.html|icons/).*)"],
};

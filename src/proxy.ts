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
  matcher: ["/((?!login|api/health|_next/static|_next/image|favicon.ico).*)"],
};

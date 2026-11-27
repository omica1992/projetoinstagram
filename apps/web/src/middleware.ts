import { NextResponse, type NextRequest } from "next/server";

// Barreira leve: sem cookie de sessão → login. A validação real da sessão é feita no servidor (lib/auth).
export function middleware(req: NextRequest) {
  const hasSession = req.cookies.has("mibia_session");
  const isLogin = req.nextUrl.pathname.startsWith("/login");
  if (!hasSession && !isLogin) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

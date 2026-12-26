// import { NextRequest, NextResponse } from "next/server";

// export const runtime = "nodejs";a
// export const dynamic = "force-dynamic";

// function buildCorsHeaders(req: NextRequest): HeadersInit {
//   const origin = req.headers.get("origin") || "*";
//   return {
//     "Access-Control-Allow-Origin": origin,
//     "Access-Control-Allow-Methods": "GET, OPTIONS",
//     "Access-Control-Allow-Headers": "Content-Type, Cache-Control, Authorization",
//     "Access-Control-Max-Age": "86400",
//     "Cache-Control": "no-store",
//     Vary: "Origin",
//   };
// }

// // Handle browser CORS preflight
// export async function OPTIONS(req: NextRequest) {
//   return new NextResponse(null, {
//     status: 204,
//     headers: buildCorsHeaders(req),
//   });
// }

// export async function GET(req: NextRequest) {
//   const corsHeaders = buildCorsHeaders(req);
//   const reference = req.nextUrl.searchParams.get("reference")?.trim() || "";

//   if (!reference) {
//     return NextResponse.json(
//       {
//         verified: false,
//         status: "error",
//         error: "Missing reference query parameter",
//       },
//       { status: 400, headers: corsHeaders }
//     );
//   }

//   const secretKey = process.env.PAYSTACK_SECRET_KEY;
//   if (!secretKey) {
//     return NextResponse.json(
//       {
//         verified: false,
//         status: "error",
//         error: "Missing PAYSTACK_SECRET_KEY",
//       },
//       { status: 500, headers: corsHeaders }
//     );
//   }

//   try {
//     const paystackRes = await fetch(
//       `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
//       {
//         method: "GET",
//         headers: {
//           Authorization: `Bearer ${secretKey}`,
//           "Content-Type": "application/json",
//         },
//         cache: "no-store",
//       }
//     );

//     const payload = await paystackRes.json().catch(() => ({}));
//     const txStatus = String(payload?.data?.status || "").toLowerCase();
//     const verified =
//       paystackRes.ok && payload?.status === true && txStatus === "success";

//     return NextResponse.json(
//       {
//         verified,
//         status: txStatus || (paystackRes.ok ? "pending" : "error"),
//         reference: payload?.data?.reference || reference,
//         amountKobo: payload?.data?.amount ?? null,
//         requestedAmountKobo: payload?.data?.requested_amount ?? null,
//         currency: payload?.data?.currency ?? "NGN",
//         paidAt: payload?.data?.paid_at ?? null,
//         channel: payload?.data?.channel ?? null,
//         message: payload?.message ?? null,
//       },
//       {
//         status: paystackRes.ok ? 200 : paystackRes.status,
//         headers: corsHeaders,
//       }
//     );
//   } catch (error) {
//     return NextResponse.json(
//       {
//         verified: false,
//         status: "error",
//         error: "Failed to verify transaction with Paystack",
//         details: (error as Error).message,
//       },
//       { status: 502, headers: corsHeaders }
//     );
//   }
// }







// Next.js App Router: app/api/paystack-verify/route.ts
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildCorsHeaders(req: NextRequest): HeadersInit {
  return {
    "Access-Control-Allow-Origin": req.headers.get("origin") || "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Cache-Control, Authorization",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
}

export async function GET(req: NextRequest) {
  const headers = buildCorsHeaders(req);
  const reply = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers });

  const reference = req.nextUrl.searchParams.get("reference")?.trim() || "";
  if (!reference) {
    return reply({ verified: false, status: "error", error: "Missing reference query parameter" }, 400);
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!secretKey) {
    return reply({ verified: false, status: "error", error: "Missing PAYSTACK_SECRET_KEY" }, 500);
  }

  try {
    const res = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${secretKey}` },
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      }
    );
    const payload = await res.json().catch(() => ({}));

    // Paystack has no record until the customer attempts payment: that is "pending", not a failure
    if (!res.ok && /not found/i.test(String(payload?.message))) {
      return reply({ verified: false, status: "pending", reference, message: payload.message });
    }

    const txStatus = String(payload?.data?.status || "").toLowerCase();
    const verified = res.ok && payload?.status === true && txStatus === "success";

    return reply(
      {
        verified,
        status: txStatus || (res.ok ? "pending" : "error"),
        reference: payload?.data?.reference || reference,
        amountKobo: payload?.data?.amount ?? null,
        requestedAmountKobo: payload?.data?.requested_amount ?? null,
        currency: payload?.data?.currency ?? "NGN",
        paidAt: payload?.data?.paid_at ?? null,
        channel: payload?.data?.channel ?? null,
        message: payload?.message ?? null,
      },
      res.ok ? 200 : res.status
    );
  } catch (error) {
    return reply(
      {
        verified: false,
        status: "error",
        error: "Failed to verify transaction with Paystack",
        details: (error as Error).message,
      },
      502
    );
  }
}
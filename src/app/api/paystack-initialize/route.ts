// Next.js App Router: app/api/paystack-initialize/route.ts
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildCorsHeaders(req: NextRequest): HeadersInit {
  return {
    "Access-Control-Allow-Origin": req.headers.get("origin") || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Cache-Control, Authorization",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
}

export async function POST(req: NextRequest) {
  const headers = buildCorsHeaders(req);
  const reply = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers });

  const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!secretKey) {
    return reply({ success: false, error: "Missing PAYSTACK_SECRET_KEY" }, 500);
  }

  let body: {
    email?: string;
    amount?: number | string;
    reference?: string;
    userId?: string | number;
    service?: string;
    callbackUrl?: string;
  };

  try {
    body = await req.json();
  } catch {
    return reply({ success: false, error: "Invalid JSON body" }, 400);
  }

  const email = String(body.email || "").trim();
  const amountNaira = Number(body.amount);
  const reference =
    String(body.reference || "").trim() ||
    `ELXPAY${Date.now()}${Math.floor(Math.random() * 999)}`;
  const userId = body.userId ?? 0;
  const service = String(body.service || "Wallet Top-up").trim();

  if (!email) {
    return reply({ success: false, error: "Missing email" }, 400);
  }

  if (!Number.isFinite(amountNaira) || amountNaira < 100) {
    return reply(
      { success: false, error: "Minimum top-up amount is ₦100.00" },
      400
    );
  }

  const amountKobo = Math.round(amountNaira * 100);

  try {
    const paystackPayload: Record<string, unknown> = {
      email,
      amount: amountKobo,
      currency: "NGN",
      reference,
      channels: ["card", "bank", "bank_transfer", "ussd", "qr"],
      metadata: {
        project: "elexdon_pay",
        user_id: userId,
        service,
        custom_fields: [
          {
            display_name: "Project",
            variable_name: "project",
            value: "elexdon_pay",
          },
          {
            display_name: "User ID",
            variable_name: "user_id",
            value: String(userId),
          },
        ],
      },
    };

    if (body.callbackUrl) {
      paystackPayload.callback_url = String(body.callbackUrl).trim();
    }

    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(paystackPayload),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });

    const payload = await res.json().catch(() => ({}));

    if (!res.ok || payload?.status !== true || !payload?.data?.authorization_url) {
      return reply(
        {
          success: false,
          error: payload?.message || "Failed to initialize Paystack transaction",
          reference,
        },
        res.ok ? 400 : res.status
      );
    }

    return reply({
      success: true,
      authorization_url: payload.data.authorization_url,
      access_code: payload.data.access_code,
      reference: payload.data.reference || reference,
      amountKobo,
      currency: "NGN",
    });
  } catch (error) {
    return reply(
      {
        success: false,
        error: "Failed to initialize transaction with Paystack",
        details: (error as Error).message,
      },
      502
    );
  }
}
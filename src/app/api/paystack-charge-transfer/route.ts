// // Next.js App Router: app/api/paystack-charge-transfer/route.ts
// import { NextRequest, NextResponse } from "next/server";

// export const runtime = "nodejs";
// export const dynamic = "force-dynamic";

// function buildCorsHeaders(req: NextRequest): HeadersInit {
//   return {
//     "Access-Control-Allow-Origin": req.headers.get("origin") || "*",
//     "Access-Control-Allow-Methods": "POST, OPTIONS",
//     "Access-Control-Allow-Headers": "Content-Type, Cache-Control, Authorization",
//     "Access-Control-Max-Age": "86400",
//     "Cache-Control": "no-store",
//     Vary: "Origin",
//   };
// }

// export async function OPTIONS(req: NextRequest) {
//   return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
// }

// export async function POST(req: NextRequest) {
//   const headers = buildCorsHeaders(req);
//   const reply = (body: object, status = 200) =>
//     NextResponse.json(body, { status, headers });

//   const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
//   if (!secretKey) {
//     return reply({ success: false, error: "Missing PAYSTACK_SECRET_KEY" }, 500);
//   }

//   let body: {
//     email?: string;
//     amount?: number | string;
//     reference?: string;
//     userId?: string | number;
//     service?: string;
//     expiryMinutes?: number;
//   };

//   try {
//     body = await req.json();
//   } catch {
//     return reply({ success: false, error: "Invalid JSON body" }, 400);
//   }

//   const email = String(body.email || "").trim();
//   const amountNaira = Number(body.amount);
//   const reference =
//     String(body.reference || "").trim() ||
//     `ELXPAY${Date.now()}${Math.floor(Math.random() * 999)}`;
//   const userId = body.userId ?? 0;
//   const service = String(body.service || "Wallet Top-up").trim();

//   if (!email) {
//     return reply({ success: false, error: "Missing email" }, 400);
//   }

//   if (!Number.isFinite(amountNaira) || amountNaira < 100) {
//     return reply(
//       { success: false, error: "Minimum top-up amount is ₦100.00" },
//       400
//     );
//   }

//   // Paystack enforces 15 minutes minimum and 8 hours maximum for temporary accounts
//   const rawExpiry = Number(body.expiryMinutes);
//   const expiryMinutes = Number.isFinite(rawExpiry)
//     ? Math.min(480, Math.max(15, rawExpiry))
//     : 30;
//   const accountExpiresAt = new Date(
//     Date.now() + expiryMinutes * 60 * 1000
//   ).toISOString();

//   const amountKobo = Math.round(amountNaira * 100);

//   try {
//     const paystackPayload = {
//       email,
//       amount: String(amountKobo),
//       reference,
//       bank_transfer: {
//         account_expires_at: accountExpiresAt,
//       },
//       metadata: {
//         project: "elexdon_pay",
//         user_id: userId,
//         service,
//         custom_fields: [
//           {
//             display_name: "Project",
//             variable_name: "project",
//             value: "elexdon_pay",
//           },
//           {
//             display_name: "User ID",
//             variable_name: "user_id",
//             value: String(userId),
//           },
//         ],
//       },
//     };

//     const res = await fetch("https://api.paystack.co/charge", {
//       method: "POST",
//       headers: {
//         Authorization: `Bearer ${secretKey}`,
//         "Content-Type": "application/json",
//       },
//       body: JSON.stringify(paystackPayload),
//       cache: "no-store",
//       signal: AbortSignal.timeout(12000),
//     });

//     const payload = await res.json().catch(() => ({}));
//     const data = payload?.data || {};

//     if (!res.ok || payload?.status !== true || !data?.account_number) {
//       return reply(
//         {
//           success: false,
//           error:
//             payload?.message ||
//             "Failed to generate a temporary Paystack transfer account",
//           status: data?.status || "failed",
//           reference,
//         },
//         res.ok ? 400 : res.status
//       );
//     }

//     return reply({
//       success: true,
//       reference: data.reference || reference,
//       status: data.status || "pending_bank_transfer",
//       displayText:
//         data.display_text || "Please make a transfer to the account specified",
//       accountNumber: String(data.account_number),
//       accountName: String(data.account_name || ""),
//       bankName: String(data?.bank?.name || ""),
//       accountExpiresAt: data.account_expires_at || accountExpiresAt,
//       amountNaira,
//       amountKobo,
//       currency: "NGN",
//     });
//   } catch (error) {
//     return reply(
//       {
//         success: false,
//         error: "Failed to initiate bank transfer charge with Paystack",
//         details: (error as Error).message,
//       },
//       502
//     );
//   }
// }





// Next.js App Router: app/api/paystack-charge-transfer/route.ts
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

// Optional gross-up helper (only used if applyFeeGrossUp === true)
function calculatePaystackFeeBreakdown(netNaira: number) {
  const rate = 0.015;
  const flatFee = 100;
  const feeCap = 2000;
  const waiverThreshold = 2500;

  let gross = netNaira / (1 - rate);
  if (gross >= waiverThreshold) {
    gross = (netNaira + flatFee) / (1 - rate);
  }

  gross = Math.ceil(gross);

  let fee = gross - netNaira;
  if (fee > feeCap) {
    fee = feeCap;
    gross = Math.ceil(netNaira + feeCap);
  }

  return {
    netNaira,
    feeNaira: Number(fee.toFixed(2)),
    grossNaira: gross,
    grossKobo: Math.round(gross * 100),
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
    expiryMinutes?: number;
    applyFeeGrossUp?: boolean;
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
  const applyFeeGrossUp = Boolean(body.applyFeeGrossUp);

  if (!email) {
    return reply({ success: false, error: "Missing email" }, 400);
  }

  if (!Number.isFinite(amountNaira) || amountNaira < 100) {
    return reply(
      { success: false, error: "Minimum top-up amount is ₦100.00" },
      400
    );
  }

  // Paystack enforces 15 minutes minimum and 8 hours maximum for temporary accounts
  const rawExpiry = Number(body.expiryMinutes);
  const expiryMinutes = Number.isFinite(rawExpiry)
    ? Math.min(480, Math.max(15, rawExpiry))
    : 30;
  const accountExpiresAt = new Date(
    Date.now() + expiryMinutes * 60 * 1000
  ).toISOString();

  const feeBreakdown = calculatePaystackFeeBreakdown(amountNaira);
  const chargedAmountNaira = applyFeeGrossUp
    ? feeBreakdown.grossNaira
    : amountNaira;
  const amountKobo = Math.round(chargedAmountNaira * 100);

  try {
    const paystackPayload = {
      email,
      amount: String(amountKobo),
      reference,
      bank_transfer: {
        account_expires_at: accountExpiresAt,
      },
      metadata: {
        project: "elexdon_pay",
        user_id: userId,
        service,
        wallet_credit_naira: amountNaira,
        fee_gross_up_applied: applyFeeGrossUp,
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
          {
            display_name: "Wallet Credit",
            variable_name: "wallet_credit",
            value: `NGN ${amountNaira}`,
          },
        ],
      },
    };

    const res = await fetch("https://api.paystack.co/charge", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(paystackPayload),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });

    const payload = await res.json().catch(() => ({}));
    const data = payload?.data || {};

    if (!res.ok || payload?.status !== true || !data?.account_number) {
      return reply(
        {
          success: false,
          error:
            payload?.message ||
            "Failed to generate a temporary Paystack transfer account",
          status: data?.status || "failed",
          reference,
        },
        res.ok ? 400 : res.status
      );
    }

    const paystackReturnedKobo = Number(data?.amount);
    const effectiveKobo =
      Number.isFinite(paystackReturnedKobo) && paystackReturnedKobo > 0
        ? paystackReturnedKobo
        : amountKobo;
    const totalPayableNaira = Number((effectiveKobo / 100).toFixed(2));
    const feeNaira = Number(
      Math.max(0, totalPayableNaira - amountNaira).toFixed(2)
    );

    return reply({
      success: true,
      reference: data.reference || reference,
      status: data.status || "pending_bank_transfer",
      displayText:
        data.display_text || "Please make a transfer to the account specified",
      accountNumber: String(data.account_number),
      accountName: String(data.account_name || ""),
      bankName: String(data?.bank?.name || ""),
      accountExpiresAt: data.account_expires_at || accountExpiresAt,
      amountNaira, // Net wallet credit (matches fundingAmount)
      walletCreditNaira: amountNaira,
      feeNaira,
      totalPayableNaira,
      amountKobo: effectiveKobo,
      currency: "NGN",
    });
  } catch (error) {
    return reply(
      {
        success: false,
        error: "Failed to initiate bank transfer charge with Paystack",
        details: (error as Error).message,
      },
      502
    );
  }
}
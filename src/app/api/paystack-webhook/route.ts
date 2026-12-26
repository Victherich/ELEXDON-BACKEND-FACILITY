


// // src/app/api/paystack/route.ts
// import { NextRequest, NextResponse } from "next/server";
// import crypto from "crypto";

// /**
//  * ✅ Paystack Webhook Handler (TypeScript)
//  * - Verifies Paystack signature
//  * - Saves webhook payload to Firestore
//  * - Safe for Vercel / Next.js 15+
//  */
// export async function POST(req: NextRequest) {
//   try {
//     // 🔒 Paystack sends the raw body as text
//     const rawBody = await req.text();
//     const paystackSignature = req.headers.get("x-paystack-signature");

//     if (!paystackSignature) {
//       return NextResponse.json({ error: "Missing signature" }, { status: 400 });
//     }

//     // ✅ Verify signature using your Paystack secret key
//     const hash = crypto
//       .createHmac("sha512", process.env.PAYSTACK_SECRET_KEY as string)
//       .update(rawBody)
//       .digest("hex");

//     if (hash !== paystackSignature) {
//       return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
//     }

//     // ✅ Parse the verified JSON payload
//     const event = JSON.parse(rawBody);

//     // 🧩 Dynamically import Firebase (avoids build-time errors)
//     const { db } = await import("@/lib/firebase");
//     const { collection, addDoc } = await import("firebase/firestore");

//     // 💾 Save webhook event in Firestore
//     await addDoc(collection(db, "paystack_webhooks"), {
//       event: event.event,
//       data: event.data,
//       createdAt: new Date().toISOString(),
//     });

//     return NextResponse.json({ status: "Webhook processed successfully" }, { status: 200 });
//   } catch (error) {
//     console.error("⚠️ Paystack Webhook Error:", error);
//     return NextResponse.json(
//       { error: "Webhook processing failed", details: (error as Error).message },
//       { status: 500 }
//     );
//   }
// }






import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ProjectWebhookConfig = {
  projectKey: string;
  refPrefix?: string;
  webhookUrl: string;
  internalToken?: string;
  isActive?: boolean;
};

function verifySignature(rawBody: string, signature: string, secretKey: string): boolean {
  const computed = crypto
    .createHmac("sha512", secretKey)
    .update(rawBody, "utf8")
    .digest("hex");

  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  try {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (!secretKey) {
      return NextResponse.json({ error: "Missing PAYSTACK_SECRET_KEY" }, { status: 500 });
    }

    // 1. Read raw body & verify Paystack signature
    const rawBody = await req.text();
    const paystackSignature = req.headers.get("x-paystack-signature");

    if (!paystackSignature) {
      return NextResponse.json({ error: "Missing signature" }, { status: 400 });
    }

    if (!verifySignature(rawBody, paystackSignature, secretKey)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
    }

    const event = JSON.parse(rawBody) as {
      event?: string;
      data?: {
        reference?: string;
        transfer_code?: string;
        metadata?: { project?: string; project_key?: string };
      };
    };

    const eventType = event?.event ?? "unknown";
    const data = event?.data ?? {};
    const reference =
      data.reference ||
      data.transfer_code ||
      `NO_REF_${crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 16)}`;

    let projectKey = String(
      data.metadata?.project ?? data.metadata?.project_key ?? ""
    ).trim();

    // 2. Dynamically import Firebase
    const { db } = await import("@/lib/firebase");
    const {
      collection,
      addDoc,
      doc,
      updateDoc,
      getDocs,
      query,
      where,
      limit,
    } = await import("firebase/firestore");

    const webhooksCol = collection(db, "paystack_webhooks");
    const nowIso = new Date().toISOString();

    // 3. Check if this (event, reference) is already saved in Firestore
    const existingSnap = await getDocs(
      query(
        webhooksCol,
        where("event", "==", eventType),
        where("reference", "==", reference),
        limit(1)
      )
    );

    let webhookDocId: string;
    let currentAttempts = 0;

    if (!existingSnap.empty) {
      const existingDoc = existingSnap.docs[0];
      const existingData = existingDoc.data() as {
        allWebhooksSuccessful?: boolean;
        attempts?: number;
        projectKey?: string | null;
      };

      webhookDocId = existingDoc.id;
      currentAttempts = existingData.attempts ?? 0;
      if (!projectKey && existingData.projectKey) {
        projectKey = existingData.projectKey;
      }

      // Already succeeded on both main and project webhooks -> return 200 immediately
      if (existingData.allWebhooksSuccessful === true) {
        return NextResponse.json(
          {
            status: "Already processed successfully",
            webhookId: webhookDocId,
            reference,
            allWebhooksSuccessful: true,
          },
          { status: 200 }
        );
      }
    } else {
      // First time seeing this event -> save to Firestore with main webhook marked successful
      const created = await addDoc(webhooksCol, {
        event: eventType,
        reference,
        projectKey: projectKey || null,
        targetUrl: null,
        mainWebhookStatus: "success",
        projectWebhookStatus: "pending",
        allWebhooksSuccessful: false,
        overallStatus: "main_webhook_saved",
        forwardHttpCode: null,
        forwardResponse: null,
        attempts: 0,
        data: event.data ?? null,
        rawBody,
        createdAt: nowIso,
        lastAttemptAt: null,
        completedAt: null,
      });

      webhookDocId = created.id;
    }

    const webhookDocRef = doc(db, "paystack_webhooks", webhookDocId);
    const nextAttemptCount = currentAttempts + 1;

    // 4. Resolve target project webhook dynamically from Firestore (`project_webhooks`)
    let route: ProjectWebhookConfig | null = null;
    const registryCol = collection(db, "project_webhooks");

    if (projectKey) {
      const snapByKey = await getDocs(
        query(
          registryCol,
          where("projectKey", "==", projectKey),
          where("isActive", "==", true),
          limit(1)
        )
      );
      if (!snapByKey.empty) {
        route = snapByKey.docs[0].data() as ProjectWebhookConfig;
      }
    }

    if (!route && reference) {
      const activeSnap = await getDocs(query(registryCol, where("isActive", "==", true)));
      const candidates = activeSnap.docs
        .map((d) => d.data() as ProjectWebhookConfig)
        .filter((cfg) => typeof cfg.refPrefix === "string" && cfg.refPrefix.length > 0)
        .sort((a, b) => (b.refPrefix?.length ?? 0) - (a.refPrefix?.length ?? 0));

      const matched = candidates.find((cfg) => reference.startsWith(cfg.refPrefix!));
      if (matched) {
        route = matched;
        projectKey = matched.projectKey;
      }
    }

    if (!route?.webhookUrl) {
      await updateDoc(webhookDocRef, {
        projectKey: projectKey || null,
        projectWebhookStatus: "unrouted",
        allWebhooksSuccessful: false,
        overallStatus: "project_webhook_unrouted",
        attempts: nextAttemptCount,
        lastAttemptAt: new Date().toISOString(),
      });

      // Return 502 so Paystack retries
      return NextResponse.json(
        {
          error: "No active project webhook route found; letting Paystack retry",
          webhookId: webhookDocId,
          reference,
          projectKey: projectKey || null,
        },
        { status: 502 }
      );
    }

    // 5. Forward exact raw body to the project webhook and wait for its response
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);

    let forwardHttpCode = 0;
    let forwardResponse = "";
    let childOk = false;

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-paystack-signature": paystackSignature,
        "x-webhook-project": route.projectKey,
        "x-webhook-event-id": webhookDocId,
        "x-webhook-attempt": String(nextAttemptCount),
      };
      if (route.internalToken) {
        headers["x-internal-webhook-token"] = route.internalToken;
      }

      const forwardRes = await fetch(route.webhookUrl, {
        method: "POST",
        headers,
        body: rawBody,
        signal: controller.signal,
      });

      forwardHttpCode = forwardRes.status;
      forwardResponse = (await forwardRes.text()).slice(0, 2000);
const contentType = forwardRes.headers.get("content-type") || "";
const looksLikeHtml =
  contentType.includes("text/html") ||
  /^\s*<!doctype html/i.test(forwardResponse) ||
  /^\s*<html/i.test(forwardResponse);

childOk = forwardRes.ok && !looksLikeHtml;



    //   childOk = forwardRes.ok; // strictly 200-299
    } catch (err) {
      forwardResponse = `FETCH_ERR: ${(err as Error).message}`.slice(0, 2000);
      childOk = false;
    } finally {
      clearTimeout(timeout);
    }

    const attemptTimestamp = new Date().toISOString();

    if (!childOk) {
      await updateDoc(webhookDocRef, {
        projectKey: route.projectKey,
        targetUrl: route.webhookUrl,
        projectWebhookStatus: "failed",
        allWebhooksSuccessful: false,
        overallStatus: "project_webhook_failed",
        forwardHttpCode,
        forwardResponse,
        attempts: nextAttemptCount,
        lastAttemptAt: attemptTimestamp,
      });

      // Do NOT return 200 -> Paystack will retry
      return NextResponse.json(
        {
          error: "Child webhook failed; letting Paystack retry",
          webhookId: webhookDocId,
          projectKey: route.projectKey,
          forwardHttpCode,
        },
        { status: 502 }
      );
    }

    // 6. Child returned 200-299 -> mark BOTH main and project webhooks successful, then return 200
    await updateDoc(webhookDocRef, {
      projectKey: route.projectKey,
      targetUrl: route.webhookUrl,
      mainWebhookStatus: "success",
      projectWebhookStatus: "success",
      allWebhooksSuccessful: true,
      overallStatus: "all_webhooks_successful",
      forwardHttpCode,
      forwardResponse,
      attempts: nextAttemptCount,
      lastAttemptAt: attemptTimestamp,
      completedAt: attemptTimestamp,
    });

    return NextResponse.json(
      {
        status: "All webhooks processed successfully",
        webhookId: webhookDocId,
        projectKey: route.projectKey,
        allWebhooksSuccessful: true,
        forwardHttpCode,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("⚠️ Paystack Webhook Router Error:", error);
    return NextResponse.json(
      {
        error: "Webhook router error; letting Paystack retry",
        details: (error as Error).message,
      },
      { status: 502 }
    );
  }
}
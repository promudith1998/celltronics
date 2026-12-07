import {
  Client,
  Environment,
  OrdersController,
  PaymentsController,
  CheckoutPaymentIntent,
  OrderApplicationContextShippingPreference,
  OrderApplicationContextUserAction,
} from '@paypal/paypal-server-sdk';

export class PayPalApiError extends Error {
  issue?: string;
  debugId?: string;
  httpStatus?: number;

  constructor(
    message: string,
    options?: { issue?: string; debugId?: string; httpStatus?: number }
  ) {
    super(message);
    this.name = 'PayPalApiError';
    this.issue = options?.issue;
    this.debugId = options?.debugId;
    this.httpStatus = options?.httpStatus;
  }
}

function isLiveEnvironment(env?: string): boolean {
  const normalized = (env || '').trim().toLowerCase();
  return normalized === 'production' || normalized === 'live';
}

export function getPayPalEnvironmentName(): 'live' | 'sandbox' {
  return isLiveEnvironment(process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT) ? 'live' : 'sandbox';
}

/**
 * Extracts structured error details from PayPal Server SDK ApiError responses.
 */
export function extractPayPalError(
  error: any,
  fallback: string
): { message: string; issue?: string; debugId?: string; httpStatus?: number } {
  if (!error) return { message: fallback };

  if (error instanceof PayPalApiError) {
    return {
      message: error.message,
      issue: error.issue,
      debugId: error.debugId,
      httpStatus: error.httpStatus,
    };
  }

  const httpStatus = typeof error?.statusCode === 'number' ? error.statusCode : undefined;

  let parsed: any = error?.result;
  if (!parsed && typeof error?.body === 'string') {
    try {
      parsed = JSON.parse(error.body);
    } catch {
      parsed = null;
    }
  }

  if (parsed) {
    const firstDetail = Array.isArray(parsed.details) ? parsed.details[0] : null;
    const issueCode: string | undefined = firstDetail?.issue || parsed.name || undefined;
    const issuePrefix = issueCode ? `[${issueCode}] ` : '';
    const desc =
      firstDetail?.description ||
      parsed.error_description ||
      parsed.message ||
      error.message ||
      fallback;
    const debugId: string | undefined = parsed.debug_id || undefined;
    const debugSuffix = debugId ? ` (debug_id: ${debugId})` : '';
    return {
      message: `${issuePrefix}${desc}${debugSuffix}`,
      issue: issueCode,
      debugId,
      httpStatus,
    };
  }

  return {
    message: error?.message || fallback,
    httpStatus,
  };
}

/**
 * Extracts human-readable error details from PayPal Server SDK ApiError responses.
 */
export function formatPayPalError(error: any, fallback: string): string {
  return extractPayPalError(error, fallback).message;
}

function getPayPalClient(): Client | null {
  const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return null;
  }

  return new Client({
    clientCredentialsAuthCredentials: {
      oAuthClientId: clientId,
      oAuthClientSecret: clientSecret,
    },
    environment: isLiveEnvironment(process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT)
      ? Environment.Production
      : Environment.Sandbox,
  });
}

export interface CustomerShippingInfo {
  firstName?: string;
  lastName?: string;
  email?: string;
  address?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  countryCode?: string;
}

/**
 * Creates a PayPal order using the OrdersController
 * @param amount Total amount formatted as string (e.g. "49.99")
 * @param currency Currency code (default: CAD for Canadian CellCentral store)
 * @param referenceId Optional merchant reference identifier
 * @param customer Optional customer shipping address for automated pre-filling
 */
export async function createPayPalOrder(
  amount: string,
  currency: string = 'CAD',
  referenceId?: string,
  customer?: CustomerShippingInfo
): Promise<string> {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('Invalid payment amount. Amount must be greater than 0.');
  }

  const client = getPayPalClient();

  if (!client) {
    // If credentials are not yet configured in .env.local, return a demo simulated order ID
    console.warn(
      'PayPal credentials missing (NEXT_PUBLIC_PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET). Generating simulated order ID.'
    );
    return `DEMO-ORDER-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  }

  const ordersController = new OrdersController(client);

  const fullName = [customer?.firstName, customer?.lastName]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(' ');
  const trimmedAddress = (customer?.address || '').trim().slice(0, 300);
  const trimmedCity = (customer?.city || '').trim().slice(0, 120);
  const trimmedProvince = (customer?.province || 'ON').trim().slice(0, 60);
  const trimmedPostal = (customer?.postalCode || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 16);
  const countryCode = (customer?.countryCode || 'CA').trim().toUpperCase().slice(0, 2) || 'CA';

  // Only send shipping address when the customer actually supplied street, city, and postal code.
  // Avoid injecting placeholder addresses or mixing shipping with NO_SHIPPING.
  const hasCompleteShippingAddress = Boolean(trimmedAddress && trimmedCity && trimmedPostal);
  const shipping = hasCompleteShippingAddress
    ? {
        name: fullName ? { fullName } : undefined,
        address: {
          addressLine1: trimmedAddress,
          adminArea2: trimmedCity,
          adminArea1: trimmedProvince || 'ON',
          postalCode: trimmedPostal,
          countryCode,
        },
      }
    : undefined;

  try {
    // IMPORTANT: Do NOT set `paymentSource: { paypal: ... }` here.
    // Pre-binding payment_source.paypal puts the order into PAYER_ACTION_REQUIRED
    // locked to the PayPal Wallet and causes Debit/Credit Card (Visa/Mastercard/Amex)
    // checkouts to fail. Keeping the order in CREATED status lets the PayPal JS SDK
    // attach either PayPal Wallet or Card dynamically.
    const { result } = await ordersController.createOrder({
      body: {
        intent: CheckoutPaymentIntent.Capture,
        purchaseUnits: [
          {
            referenceId: referenceId || `CC-${Date.now()}`,
            amount: {
              currencyCode: currency,
              value: numericAmount.toFixed(2),
            },
            shipping,
          },
        ],
        applicationContext: {
          brandName: 'CellCentral Mobile Accessories',
          shippingPreference: hasCompleteShippingAddress
            ? OrderApplicationContextShippingPreference.SetProvidedAddress
            : OrderApplicationContextShippingPreference.NoShipping,
          userAction: OrderApplicationContextUserAction.PayNow,
        },
      },
    });

    if (!result.id) {
      throw new PayPalApiError('PayPal order creation failed: missing order ID', {
        httpStatus: 502,
      });
    }

    return result.id;
  } catch (error: any) {
    const parsed = extractPayPalError(error, 'PayPal order creation failed');
    throw new PayPalApiError(parsed.message, {
      issue: parsed.issue,
      debugId: parsed.debugId,
      httpStatus: parsed.httpStatus,
    });
  }
}

/**
 * Captures an approved PayPal order and returns normalized receipt details alongside raw result
 * @param orderId PayPal Order ID
 */
export async function capturePayPalOrder(orderId: string): Promise<any> {
  const client = getPayPalClient();

  if (!client || orderId.startsWith('DEMO-ORDER-')) {
    // Simulated capture in demo/sandbox without credentials
    return {
      id: orderId,
      status: 'COMPLETED',
      simulated: true,
      environment: 'demo',
      captureId: `CAPTURE-${Date.now()}`,
      captureStatus: 'COMPLETED',
      paymentSourceType: 'paypal',
      cardBrand: null,
      cardLastDigits: null,
      cardType: null,
    };
  }

  const ordersController = new OrdersController(client);
  try {
    const { result } = await ordersController.captureOrder({
      id: orderId,
      prefer: 'return=representation',
    });

    const capture = result.purchaseUnits?.[0]?.payments?.captures?.[0];
    const captureStatus = capture?.status || result.status;

    if (captureStatus === 'DECLINED' || captureStatus === 'FAILED') {
      const reason = capture?.statusDetails?.reason || 'Payment was declined by the card issuer.';
      throw new PayPalApiError(`Payment ${captureStatus}: ${reason}`, {
        issue: 'INSTRUMENT_DECLINED',
        httpStatus: 422,
      });
    }

    const cardSource = result.paymentSource?.card;
    const paymentSourceType = cardSource
      ? 'card'
      : result.paymentSource?.applePay
      ? 'apple_pay'
      : 'paypal';

    const payerGiven = result.payer?.name?.givenName || '';
    const payerSurname = result.payer?.name?.surname || '';
    const payerName = `${payerGiven} ${payerSurname}`.trim() || cardSource?.name || undefined;

    return {
      ...result,
      environment: getPayPalEnvironmentName(),
      captureId: capture?.id || null,
      captureStatus: captureStatus || null,
      capturedAmount: capture?.amount?.value || null,
      capturedCurrency: capture?.amount?.currencyCode || 'CAD',
      payerEmail: result.payer?.emailAddress || null,
      payerName: payerName || null,
      paymentSourceType,
      cardBrand: cardSource?.brand || null,
      cardLastDigits: cardSource?.lastDigits || null,
      cardType: cardSource?.type || null,
      createTime: capture?.createTime || result.createTime || new Date().toISOString(),
    };
  } catch (error: any) {
    const parsed = extractPayPalError(error, 'Failed to capture PayPal order');
    throw new PayPalApiError(parsed.message, {
      issue: parsed.issue,
      debugId: parsed.debugId,
      httpStatus: parsed.httpStatus,
    });
  }
}

/**
 * Issues a full refund for a captured PayPal payment (Admin-only action)
 */
export async function refundPayPalCapture(captureId: string, noteToPayer?: string): Promise<any> {
  const client = getPayPalClient();
  if (!client) {
    throw new Error('PayPal credentials are not configured.');
  }

  const paymentsController = new PaymentsController(client);
  try {
    const { result } = await paymentsController.refundCapturedPayment({
      captureId,
      prefer: 'return=representation',
      body: noteToPayer ? { noteToPayer } : undefined,
    });
    return {
      ...result,
      refundId: result.id,
      status: result.status,
      amount: result.amount?.value || null,
      currency: result.amount?.currencyCode || 'CAD',
      environment: getPayPalEnvironmentName(),
    };
  } catch (error: any) {
    throw new Error(formatPayPalError(error, 'Failed to refund PayPal capture'));
  }
}

/**
 * Checks PayPal API endpoint reachability, credentials, and token acquisition.
 */
export async function checkPayPalConnectivity(): Promise<{
  reachable: boolean;
  credentialsConfigured: boolean;
  environment: string;
  clientIdMasked: string | null;
  authenticated: boolean;
  message: string;
  details?: any;
}> {
  const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  const environment = process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT || 'sandbox';

  if (!clientId || !clientSecret || clientId === 'your_sandbox_client_id_here') {
    return {
      reachable: true,
      credentialsConfigured: false,
      environment,
      clientIdMasked: null,
      authenticated: false,
      message: 'PayPal credentials are not yet configured in .env.local. NEXT_PUBLIC_PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET are required.',
    };
  }

  const clientIdMasked =
    clientId.length > 8 ? `${clientId.slice(0, 4)}••••${clientId.slice(-4)}` : '••••';

  const isLive = isLiveEnvironment(environment);
  const host = isLive
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';

  try {
    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetch(`${host}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      cache: 'no-store',
    });

    if (res.ok) {
      const data = await res.json();
      return {
        reachable: true,
        credentialsConfigured: true,
        environment,
        clientIdMasked,
        authenticated: true,
        message: `Successfully connected to PayPal ${environment.toUpperCase()} API! Access token acquired.`,
        details: {
          app_id: data.app_id,
          expires_in: data.expires_in,
          token_type: data.token_type,
        },
      };
    } else {
      const errData = await res.json().catch(() => ({}));
      return {
        reachable: true,
        credentialsConfigured: true,
        environment,
        clientIdMasked,
        authenticated: false,
        message: `PayPal authentication failed (${res.status} ${res.statusText}): ${errData.error_description || errData.message || 'Invalid Client ID or Secret'}.`,
        details: errData,
      };
    }
  } catch (error: any) {
    return {
      reachable: false,
      credentialsConfigured: true,
      environment,
      clientIdMasked,
      authenticated: false,
      message: `Network error reaching PayPal API: ${error.message}`,
    };
  }
}



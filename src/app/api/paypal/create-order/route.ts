import { NextResponse } from 'next/server';
import { createPayPalOrder, extractPayPalError } from '@/lib/paypal';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const amount = body.amount || '0.00';
    const currency = body.currency || 'CAD';
    const referenceId = body.referenceId;
    const customer = body.customer;

    const orderId = await createPayPalOrder(amount, currency, referenceId, customer);
    return NextResponse.json({ id: orderId });
  } catch (error: any) {
    console.error('API Error creating PayPal order:', error);
    const parsed = extractPayPalError(error, 'Failed to create PayPal order');
    const status =
      parsed.httpStatus && parsed.httpStatus >= 400 && parsed.httpStatus < 600
        ? parsed.httpStatus
        : 500;
    return NextResponse.json(
      {
        error: parsed.message,
        issue: parsed.issue || null,
        debugId: parsed.debugId || null,
      },
      { status }
    );
  }
}


import { NextResponse } from 'next/server';
import { capturePayPalOrder, extractPayPalError } from '@/lib/paypal';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const orderId = body.orderId;

    if (!orderId) {
      return NextResponse.json({ error: 'Order ID is required' }, { status: 400 });
    }

    const result = await capturePayPalOrder(orderId);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('API Error capturing PayPal order:', error);
    const parsed = extractPayPalError(error, 'Failed to capture PayPal order');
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


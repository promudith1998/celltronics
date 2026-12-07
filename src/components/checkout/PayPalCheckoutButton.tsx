'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { PayPalScriptProvider, PayPalButtons, FUNDING } from '@paypal/react-paypal-js';
import { ShieldCheck, AlertCircle, Loader2, CreditCard } from 'lucide-react';

export interface PayPalCustomerInfo {
  firstName?: string;
  lastName?: string;
  email?: string;
  address?: string;
  city?: string;
  province?: string;
  postalCode?: string;
}

export type PayPalCheckoutMode = 'all' | 'paypal' | 'card';

interface PayPalCheckoutButtonProps {
  amount: number;
  currency?: string;
  referenceId?: string;
  customer?: PayPalCustomerInfo;
  mode?: PayPalCheckoutMode;
  onSuccess: (orderId: string, details?: any) => void;
  onError?: (err: any) => void;
  disabled?: boolean;
}

type PaymentClientError = Error & {
  issue?: string | null;
  debugId?: string | null;
};

async function apiCreateOrder(
  amountVal: string,
  currencyVal: string,
  customer?: PayPalCustomerInfo,
  referenceId?: string,
  paymentSource?: string
): Promise<string> {
  const res = await fetch('/api/paypal/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: amountVal,
      currency: currencyVal,
      customer,
      referenceId,
      paymentSource,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id) {
    const err = new Error(data.error || 'Failed to create payment order') as PaymentClientError;
    err.issue = data.issue || null;
    err.debugId = data.debugId || null;
    throw err;
  }
  return data.id;
}

async function apiCaptureOrder(orderId: string): Promise<any> {
  const res = await fetch('/api/paypal/capture-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Failed to capture payment') as PaymentClientError;
    err.issue = data.issue || null;
    err.debugId = data.debugId || null;
    throw err;
  }
  return data;
}

export const PayPalCheckoutButton: React.FC<PayPalCheckoutButtonProps> = ({
  amount,
  currency = 'CAD',
  referenceId,
  customer,
  mode = 'all',
  onSuccess,
  onError,
  disabled = false,
}) => {
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  // Keep refs to the latest props so PayPalButtons' cached createOrder/onApprove
  // closures ALWAYS use the current amount, customer details, and callbacks
  // without forcing the PayPal iframe to re-mount on every keystroke.
  const amountRef = useRef(amount);
  const currencyRef = useRef(currency);
  const referenceIdRef = useRef(referenceId);
  const customerRef = useRef(customer);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);

  amountRef.current = amount;
  currencyRef.current = currency;
  referenceIdRef.current = referenceId;
  customerRef.current = customer;
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;

  const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID;
  const isConfigured = Boolean(clientId && clientId !== 'your_sandbox_client_id_here');
  const envRaw = (process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT || 'sandbox').trim().toLowerCase();
  const sdkEnvironment: 'production' | 'sandbox' =
    envRaw === 'live' || envRaw === 'production' ? 'production' : 'sandbox';

  // Memoize options to prevent PayPalScriptProvider from tearing down and reloading the script.
  // Card funding MUST remain enabled (do NOT set disableFunding: 'card') so Visa, Mastercard,
  // Amex, and Discover payments work via PayPal's PCI-compliant Debit or Credit Card flow.
  const scriptOptions = useMemo(
    () => ({
      clientId: (clientId as string) || '',
      environment: sdkEnvironment,
      currency,
      intent: 'capture',
      components: 'buttons',
      enableFunding: 'card,applepay,paylater',
      locale: 'en_CA',
    }),
    [clientId, sdkEnvironment, currency]
  );

  const fundingSource =
    mode === 'card' ? FUNDING.CARD : mode === 'paypal' ? FUNDING.PAYPAL : undefined;

  const buttonStyle = useMemo(
    () =>
      mode === 'card'
        ? {
            layout: 'vertical' as const,
            color: 'black' as const,
            shape: 'rect' as const,
            height: 48,
          }
        : {
            layout: 'vertical' as const,
            color: 'gold' as const,
            shape: 'rect' as const,
            label: 'paypal' as const,
            height: 48,
          },
    [mode]
  );

  // Clear stale error messages when switching between card/paypal modes
  useEffect(() => {
    setErrorMessage('');
  }, [mode]);

  // Suppress harmless PayPal internal zoid component-close unhandled rejections
  useEffect(() => {
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = String(reason?.message || reason || '');
      if (
        msg.includes('Component closed') ||
        msg.includes('paypal_js_sdk_v5_unhandled_exception') ||
        msg.includes('zoid')
      ) {
        event.preventDefault();
      }
    };

    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  // Handle direct demo checkout when PayPal API keys are not yet configured in .env.local
  const handleSimulatedPayment = async () => {
    setIsProcessing(true);
    setErrorMessage('');
    try {
      const id = await apiCreateOrder(amount.toFixed(2), currency, customer, referenceId, mode);
      const captureResult = await apiCaptureOrder(id);
      setIsProcessing(false);
      onSuccess(id, {
        ...captureResult,
        paymentSourceType: mode === 'card' ? 'card' : captureResult?.paymentSourceType || 'paypal',
      });
    } catch (err: any) {
      setIsProcessing(false);
      setErrorMessage(err.message || 'Payment simulation failed.');
      if (onError) onError(err);
    }
  };

  return (
    <div style={{ width: '100%', position: 'relative' }}>
      {errorMessage && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 14px',
            borderRadius: '8px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#B91C1C',
            fontSize: '13px',
            marginBottom: '12px',
          }}
        >
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <span>{errorMessage}</span>
        </div>
      )}

      {isProcessing && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 14px',
            borderRadius: '8px',
            background: '#EFF6FF',
            border: '1px solid #BFDBFE',
            color: '#1D4ED8',
            fontSize: '13px',
            fontWeight: 600,
            marginBottom: '12px',
          }}
        >
          <Loader2 size={16} className="animate-spin" style={{ flexShrink: 0 }} />
          <span>Authorizing &amp; capturing payment securely... Please do not close this window.</span>
        </div>
      )}

      {isConfigured ? (
        <PayPalScriptProvider options={scriptOptions}>
          <PayPalButtons
            key={mode}
            fundingSource={fundingSource}
            forceReRender={[mode, currency]}
            disabled={disabled || isProcessing}
            style={buttonStyle}
            createOrder={async (data) => {
              try {
                setErrorMessage('');
                const id = await apiCreateOrder(
                  amountRef.current.toFixed(2),
                  currencyRef.current,
                  customerRef.current,
                  referenceIdRef.current,
                  data?.paymentSource
                );
                return id;
              } catch (err: any) {
                setErrorMessage(err.message || 'Could not initiate payment order.');
                if (onErrorRef.current) onErrorRef.current(err);
                throw err;
              }
            }}
            onApprove={async (data, actions) => {
              try {
                setIsProcessing(true);
                setErrorMessage('');
                const orderId = data.orderID;
                const details = await apiCaptureOrder(orderId);
                setIsProcessing(false);
                onSuccessRef.current(orderId, details);
              } catch (err: any) {
                setIsProcessing(false);
                if (err?.issue === 'INSTRUMENT_DECLINED' && actions?.restart) {
                  setErrorMessage(
                    'Your card was declined by the card issuer. Please check your card details or try another Visa/Mastercard.'
                  );
                  return actions.restart();
                }
                setErrorMessage(err.message || 'Payment capture failed.');
                if (onErrorRef.current) onErrorRef.current(err);
              }
            }}
            onCancel={(data) => {
              setIsProcessing(false);
              setErrorMessage('');
              console.info('PayPal modal/card form closed by user:', data);
            }}
            onError={(err: any) => {
              setIsProcessing(false);
              const errStr = String(err?.message || err || '');
              if (
                errStr.includes('closed') ||
                errStr.includes('detected') ||
                errStr.includes('cancel')
              ) {
                return;
              }
              setErrorMessage(
                err?.message && !errStr.includes('zoid')
                  ? `Payment error: ${err.message}`
                  : 'Payment gateway reported an error during checkout. Please check your card details and try again.'
              );
              if (onErrorRef.current) onErrorRef.current(err);
            }}
          >
            {mode === 'card' && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: '#FFF7ED',
                  border: '1px solid #FED7AA',
                  color: '#9A3412',
                  fontSize: '12.5px',
                  lineHeight: 1.5,
                }}
              >
                Direct card checkout is temporarily unavailable in this browser session. Please switch to the{' '}
                <strong>PayPal Account</strong> tab to pay with your Visa or Mastercard via PayPal.
              </div>
            )}
          </PayPalButtons>
        </PayPalScriptProvider>
      ) : (
        /* Demo & Sandbox Fallback Button with Authentic Card, PayPal & Apple Pay Branding */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {mode === 'card' ? (
            <button
              type="button"
              onClick={handleSimulatedPayment}
              disabled={disabled || isProcessing}
              style={{
                width: '100%',
                padding: '13px 20px',
                borderRadius: '8px',
                border: 'none',
                background: '#1E293B',
                color: '#FFFFFF',
                fontSize: '15px',
                fontWeight: 800,
                cursor: disabled || isProcessing ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                boxShadow: '0 4px 12px rgba(15, 23, 42, 0.25)',
                transition: 'all 0.15s ease',
                opacity: disabled || isProcessing ? 0.7 : 1,
              }}
            >
              {isProcessing ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Processing Card Payment...</span>
                </>
              ) : (
                <>
                  <CreditCard size={18} />
                  <span>Debit or Credit Card ({currency} ${amount.toFixed(2)})</span>
                </>
              )}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSimulatedPayment}
                disabled={disabled || isProcessing}
                style={{
                  width: '100%',
                  padding: '13px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#FFC439',
                  color: '#003087',
                  fontSize: '15px',
                  fontWeight: 800,
                  cursor: disabled || isProcessing ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  boxShadow: '0 4px 12px rgba(255, 196, 57, 0.35)',
                  transition: 'all 0.15s ease',
                  opacity: disabled || isProcessing ? 0.7 : 1,
                }}
              >
                {isProcessing ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    <span>Processing PayPal Transaction...</span>
                  </>
                ) : (
                  <>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M20.067 8.478c-.492 4.412-3.46 6.945-7.79 6.945h-2.13a.92.92 0 00-.91.776l-1.07 6.786a.61.61 0 01-.603.515H4.128a.61.61 0 01-.604-.707l3.056-19.38a.92.92 0 01.91-.776h5.885c3.677 0 6.223 1.94 5.692 5.841z"
                        fill="#003087"
                      />
                      <path
                        d="M20.067 8.478c-.492 4.412-3.46 6.945-7.79 6.945h-2.13a.92.92 0 00-.91.776l-1.07 6.786a.61.61 0 01-.603.515H4.128a.61.61 0 01-.604-.707l3.056-19.38a.92.92 0 01.91-.776h5.885c3.677 0 6.223 1.94 5.692 5.841z"
                        fill="#0079C1"
                        opacity="0.85"
                      />
                    </svg>
                    <span>Pay with PayPal ({currency} ${amount.toFixed(2)})</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleSimulatedPayment}
                disabled={disabled || isProcessing}
                style={{
                  width: '100%',
                  padding: '13px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#1E293B',
                  color: '#FFFFFF',
                  fontSize: '15px',
                  fontWeight: 800,
                  cursor: disabled || isProcessing ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  boxShadow: '0 4px 12px rgba(15, 23, 42, 0.25)',
                  transition: 'all 0.15s ease',
                  opacity: disabled || isProcessing ? 0.7 : 1,
                }}
              >
                {isProcessing ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    <span>Processing Card Payment...</span>
                  </>
                ) : (
                  <>
                    <CreditCard size={18} />
                    <span>Debit or Credit Card ({currency} ${amount.toFixed(2)})</span>
                  </>
                )}
              </button>
            </>
          )}

          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: '#EFF6FF',
              border: '1px solid #BFDBFE',
              fontSize: '12px',
              color: '#1E40AF',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <ShieldCheck size={14} color="#0B63F6" />
            <span>
              Demo Mode: Set PayPal API keys in <code>.env.local</code> for live Visa, Mastercard &amp; PayPal processing.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

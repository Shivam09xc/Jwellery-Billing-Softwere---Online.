/// <reference types="vite/client" />
import type { BillingApi } from '@shared/types';

declare global {
  interface Window {
    billingApi: BillingApi;
  }
}

export {};

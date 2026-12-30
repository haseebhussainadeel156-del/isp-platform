export interface CurrencyOption {
  value: string;
  label: string;
  decimals: number;
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { value: 'USD', label: 'USD — US Dollar ($)', decimals: 2 },
  { value: 'PKR', label: 'PKR — Pakistani Rupee (Rs)', decimals: 0 },
  { value: 'INR', label: 'INR — Indian Rupee (₹)', decimals: 2 },
  { value: 'BDT', label: 'BDT — Bangladeshi Taka (৳)', decimals: 2 },
  { value: 'EUR', label: 'EUR — Euro (€)', decimals: 2 },
  { value: 'GBP', label: 'GBP — British Pound (£)', decimals: 2 },
  { value: 'AED', label: 'AED — UAE Dirham', decimals: 2 },
  { value: 'SAR', label: 'SAR — Saudi Riyal', decimals: 2 },
  { value: 'TRY', label: 'TRY — Turkish Lira (₺)', decimals: 2 },
  { value: 'MYR', label: 'MYR — Malaysian Ringgit (RM)', decimals: 2 },
  { value: 'IDR', label: 'IDR — Indonesian Rupiah (Rp)', decimals: 0 },
  { value: 'PHP', label: 'PHP — Philippine Peso (₱)', decimals: 2 },
  { value: 'THB', label: 'THB — Thai Baht (฿)', decimals: 2 },
  { value: 'NGN', label: 'NGN — Nigerian Naira (₦)', decimals: 2 },
  { value: 'KES', label: 'KES — Kenyan Shilling (KSh)', decimals: 2 },
  { value: 'ZAR', label: 'ZAR — South African Rand (R)', decimals: 2 },
  { value: 'EGP', label: 'EGP — Egyptian Pound (E£)', decimals: 2 },
  { value: 'CAD', label: 'CAD — Canadian Dollar (C$)', decimals: 2 },
  { value: 'AUD', label: 'AUD — Australian Dollar (A$)', decimals: 2 },
  { value: 'NZD', label: 'NZD — New Zealand Dollar (NZ$)', decimals: 2 },
  { value: 'SGD', label: 'SGD — Singapore Dollar (S$)', decimals: 2 },
  { value: 'JPY', label: 'JPY — Japanese Yen (¥)', decimals: 0 },
  { value: 'KRW', label: 'KRW — South Korean Won (₩)', decimals: 0 },
  { value: 'CNY', label: 'CNY — Chinese Yuan (¥)', decimals: 2 },
  { value: 'BRL', label: 'BRL — Brazilian Real (R$)', decimals: 2 },
  { value: 'MXN', label: 'MXN — Mexican Peso (MX$)', decimals: 2 },
];

export function currencyDecimals(code: string): number {
  return CURRENCY_OPTIONS.find((c) => c.value === code.toUpperCase())?.decimals ?? 2;
}

export const TIMEZONE_OPTIONS = [
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
  { value: 'Asia/Karachi', label: 'Asia/Karachi (PKT, UTC+5)' },
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+5:30)' },
  { value: 'Asia/Dhaka', label: 'Asia/Dhaka (BST, UTC+6)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+4)' },
  { value: 'Asia/Riyadh', label: 'Asia/Riyadh (AST, UTC+3)' },
  { value: 'Asia/Kuala_Lumpur', label: 'Asia/Kuala_Lumpur (MYT, UTC+8)' },
  { value: 'Asia/Jakarta', label: 'Asia/Jakarta (WIB, UTC+7)' },
  { value: 'Asia/Manila', label: 'Asia/Manila (PHT, UTC+8)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT, UTC+8)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (CET/CEST)' },
  { value: 'Europe/Istanbul', label: 'Europe/Istanbul (TRT, UTC+3)' },
  { value: 'Africa/Lagos', label: 'Africa/Lagos (WAT, UTC+1)' },
  { value: 'Africa/Nairobi', label: 'Africa/Nairobi (EAT, UTC+3)' },
  { value: 'Africa/Johannesburg', label: 'Africa/Johannesburg (SAST, UTC+2)' },
  { value: 'Africa/Cairo', label: 'Africa/Cairo (EET, UTC+2)' },
  { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
  { value: 'America/Chicago', label: 'America/Chicago (CST/CDT)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PST/PDT)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST/AEDT)' },
];

export const LOCALE_OPTIONS = [
  { value: 'en', label: 'en — English' },
  { value: 'en-US', label: 'en-US — English (US)' },
  { value: 'en-GB', label: 'en-GB — English (UK)' },
  { value: 'ur-PK', label: 'ur-PK — Urdu (Pakistan)' },
  { value: 'hi-IN', label: 'hi-IN — Hindi (India)' },
  { value: 'bn-BD', label: 'bn-BD — Bengali (Bangladesh)' },
  { value: 'ar-AE', label: 'ar-AE — Arabic (UAE)' },
  { value: 'ar-SA', label: 'ar-SA — Arabic (Saudi Arabia)' },
  { value: 'tr-TR', label: 'tr-TR — Turkish' },
  { value: 'ms-MY', label: 'ms-MY — Malay' },
  { value: 'id-ID', label: 'id-ID — Indonesian' },
];

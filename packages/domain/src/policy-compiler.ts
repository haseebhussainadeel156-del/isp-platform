/**
 * Vendor-neutral RADIUS policy spec & stub compiler preview (E3 / §16.3).
 *
 * MikroTik/FreeRADIUS live adapters arrive in Phase 4. Until then, this compiler
 * emits a deterministic "would send" preview with explicit warnings for any
 * unsupported or unknown dictionary attributes (never silently dropped).
 */

import { canonicalJson } from './canonical';

export type RadiusTargetVendor = 'GENERIC_RFC' | 'MIKROTIK_STUB';

export interface RadiusExtraAttribute {
  readonly attribute: string;
  readonly value: string;
  readonly vendor?: string;
}

export interface RadiusPolicySpec {
  readonly downloadKbps: number;
  readonly uploadKbps: number;
  readonly burstDownloadKbps?: number | null;
  readonly burstUploadKbps?: number | null;
  readonly burstThresholdDownloadKbps?: number | null;
  readonly burstThresholdUploadKbps?: number | null;
  readonly burstTimeSeconds?: number | null;
  readonly priority?: number | null;
  readonly addressList?: string | null;
  readonly ipv4Pool?: string | null;
  readonly staticIpv4?: string | null;
  readonly ipv6PrefixPool?: string | null;
  readonly delegatedIpv6PrefixPool?: string | null;
  readonly vlanId?: number | null;
  readonly vrf?: string | null;
  readonly routingRealm?: string | null;
  readonly dnsServers?: readonly string[];
  readonly sessionTimeoutSeconds?: number | null;
  readonly idleTimeoutSeconds?: number | null;
  readonly simultaneousSessions?: number | null;
  readonly allowedService?: string | null;
  readonly quotaProfile?: string | null;
  readonly expiredFallbackProfile?: string | null;
  readonly disabledFallbackProfile?: string | null;
  readonly extraAttributes?: readonly RadiusExtraAttribute[];
}

export interface CompiledRadiusAttribute {
  readonly vendor: string;
  readonly attribute: string;
  readonly value: string;
  readonly source: string;
}

export interface RadiusCompileWarning {
  readonly code: string;
  readonly severity: 'WARNING' | 'INFO';
  readonly attribute?: string;
  readonly message: string;
}

export interface RadiusCompilePreview {
  readonly targetVendor: RadiusTargetVendor;
  readonly wouldSend: CompiledRadiusAttribute[];
  readonly warnings: RadiusCompileWarning[];
  readonly canonicalSpecJson: string;
  readonly specChecksum: string;
}

/** Known dictionary allow-list for stub validation. Anything outside emits a warning. */
const KNOWN_DICTIONARY_ATTRIBUTES = new Set([
  'Session-Timeout',
  'Idle-Timeout',
  'Simultaneous-Use',
  'Framed-Pool',
  'Framed-IP-Address',
  'Framed-IPv6-Pool',
  'Delegated-IPv6-Prefix-Pool',
  'Tunnel-Type',
  'Tunnel-Medium-Type',
  'Tunnel-Private-Group-Id',
  'Service-Type',
  'Reply-Message',
  'Filter-Id',
  'Class',
  'Mikrotik-Rate-Limit',
  'Mikrotik-Address-List',
  'Mikrotik-Group',
  'Mikrotik-Total-Limit',
  'DNS-Server',
  'NAS-Port-Type',
]);

/** Fast, deterministic pure-JS FNV-1a + length checksum for preview/spec matching without Node crypto. */
export function computeSpecChecksum(canonical: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `spec-${canonical.length}-${part1}${part2}`;
}

function formatKbps(kbps: number): string {
  if (kbps >= 1000 && kbps % 1000 === 0) return `${kbps / 1000}M`;
  return `${kbps}k`;
}

function formatMikrotikRateLimit(spec: RadiusPolicySpec): string {
  const rx = formatKbps(spec.uploadKbps);
  const tx = formatKbps(spec.downloadKbps);
  const base = `${rx}/${tx}`;
  if (spec.burstUploadKbps || spec.burstDownloadKbps) {
    const brx = formatKbps(spec.burstUploadKbps ?? spec.uploadKbps);
    const btx = formatKbps(spec.burstDownloadKbps ?? spec.downloadKbps);
    const trx = formatKbps(spec.burstThresholdUploadKbps ?? spec.uploadKbps);
    const ttx = formatKbps(spec.burstThresholdDownloadKbps ?? spec.downloadKbps);
    const bt = `${spec.burstTimeSeconds ?? 10}/${spec.burstTimeSeconds ?? 10}`;
    const prio = spec.priority ?? 8;
    return `${base} ${brx}/${btx} ${trx}/${ttx} ${bt} ${prio}`;
  }
  return spec.priority ? `${base} 0/0 0/0 0/0 ${spec.priority}` : base;
}

/**
 * Compiles a vendor-neutral RADIUS policy spec into a preview list of attributes
 * and warnings without making any network/router calls.
 */
export function compileRadiusPolicyPreview(
  spec: RadiusPolicySpec,
  targetVendor: RadiusTargetVendor = 'MIKROTIK_STUB',
): RadiusCompilePreview {
  const wouldSend: CompiledRadiusAttribute[] = [];
  const warnings: RadiusCompileWarning[] = [];

  // Rate limit
  if (targetVendor === 'MIKROTIK_STUB') {
    wouldSend.push({
      vendor: 'MikroTik',
      attribute: 'Mikrotik-Rate-Limit',
      value: formatMikrotikRateLimit(spec),
      source: 'rates/burst/priority',
    });
  } else {
    warnings.push({
      code: 'VENDOR_RATE_ATTR_DEFERRED',
      severity: 'WARNING',
      attribute: 'rate_limit',
      message: `GENERIC_RFC target does not define a standard bandwidth attribute for ${spec.downloadKbps}/${spec.uploadKbps} kbps; select a vendor adapter (Phase 4).`,
    });
  }

  if (spec.addressList) {
    if (targetVendor === 'MIKROTIK_STUB') {
      wouldSend.push({
        vendor: 'MikroTik',
        attribute: 'Mikrotik-Address-List',
        value: spec.addressList,
        source: 'addressList',
      });
    } else {
      warnings.push({
        code: 'UNSUPPORTED_VENDOR_ATTRIBUTE',
        severity: 'WARNING',
        attribute: 'addressList',
        message: `addressList "${spec.addressList}" requires a vendor adapter such as MikroTik.`,
      });
    }
  }

  // IPv4 / IPv6
  if (spec.staticIpv4) {
    wouldSend.push({ vendor: 'RFC-2865', attribute: 'Framed-IP-Address', value: spec.staticIpv4, source: 'staticIpv4' });
  }
  if (spec.ipv4Pool) {
    wouldSend.push({ vendor: 'RFC-2869', attribute: 'Framed-Pool', value: spec.ipv4Pool, source: 'ipv4Pool' });
  }
  if (spec.ipv6PrefixPool) {
    wouldSend.push({ vendor: 'RFC-6911', attribute: 'Framed-IPv6-Pool', value: spec.ipv6PrefixPool, source: 'ipv6PrefixPool' });
  }
  if (spec.delegatedIpv6PrefixPool) {
    wouldSend.push({
      vendor: 'RFC-6911',
      attribute: 'Delegated-IPv6-Prefix-Pool',
      value: spec.delegatedIpv6PrefixPool,
      source: 'delegatedIpv6PrefixPool',
    });
  }

  // VLAN
  if (spec.vlanId !== undefined && spec.vlanId !== null) {
    wouldSend.push({ vendor: 'RFC-2868', attribute: 'Tunnel-Type', value: 'VLAN', source: 'vlanId' });
    wouldSend.push({ vendor: 'RFC-2868', attribute: 'Tunnel-Medium-Type', value: 'IEEE-802', source: 'vlanId' });
    wouldSend.push({
      vendor: 'RFC-2868',
      attribute: 'Tunnel-Private-Group-Id',
      value: String(spec.vlanId),
      source: 'vlanId',
    });
  }

  // VRF / routing realm / DNS (stub notes or warnings)
  if (spec.vrf) {
    warnings.push({
      code: 'VRF_ADAPTER_REQUIRED',
      severity: 'INFO',
      attribute: 'vrf',
      message: `VRF "${spec.vrf}" is preserved in policy spec and will be mapped by the Phase 4 NAS adapter.`,
    });
  }
  if (spec.routingRealm) {
    warnings.push({
      code: 'REALM_ADAPTER_REQUIRED',
      severity: 'INFO',
      attribute: 'routingRealm',
      message: `Routing realm "${spec.routingRealm}" is preserved in policy spec for Phase 4 FreeRADIUS mapping.`,
    });
  }
  if (spec.dnsServers && spec.dnsServers.length > 0) {
    for (const dns of spec.dnsServers) {
      wouldSend.push({ vendor: 'PREVIEW', attribute: 'DNS-Server', value: dns, source: 'dnsServers' });
    }
    warnings.push({
      code: 'DNS_VENDOR_MAPPING_STUB',
      severity: 'INFO',
      attribute: 'DNS-Server',
      message: 'DNS server attributes use vendor-specific encodings in Phase 4.',
    });
  }

  // Timeouts & session limits
  if (spec.sessionTimeoutSeconds !== undefined && spec.sessionTimeoutSeconds !== null) {
    wouldSend.push({
      vendor: 'RFC-2865',
      attribute: 'Session-Timeout',
      value: String(spec.sessionTimeoutSeconds),
      source: 'sessionTimeoutSeconds',
    });
  }
  if (spec.idleTimeoutSeconds !== undefined && spec.idleTimeoutSeconds !== null) {
    wouldSend.push({
      vendor: 'RFC-2865',
      attribute: 'Idle-Timeout',
      value: String(spec.idleTimeoutSeconds),
      source: 'idleTimeoutSeconds',
    });
  }
  if (spec.simultaneousSessions !== undefined && spec.simultaneousSessions !== null) {
    wouldSend.push({
      vendor: 'FreeRADIUS',
      attribute: 'Simultaneous-Use',
      value: String(spec.simultaneousSessions),
      source: 'simultaneousSessions',
    });
  }
  if (spec.allowedService) {
    wouldSend.push({
      vendor: 'RFC-2865',
      attribute: 'Service-Type',
      value: spec.allowedService,
      source: 'allowedService',
    });
  }

  // Quota & fallback profiles
  if (spec.quotaProfile) {
    wouldSend.push({
      vendor: 'PREVIEW',
      attribute: 'Class',
      value: `quota:${spec.quotaProfile}`,
      source: 'quotaProfile',
    });
  }
  if (!spec.expiredFallbackProfile) {
    warnings.push({
      code: 'MISSING_EXPIRED_FALLBACK',
      severity: 'WARNING',
      attribute: 'expiredFallbackProfile',
      message: 'No expired fallback profile is configured; expired subscribers will rely on default disconnect.',
    });
  }
  if (!spec.disabledFallbackProfile) {
    warnings.push({
      code: 'MISSING_DISABLED_FALLBACK',
      severity: 'WARNING',
      attribute: 'disabledFallbackProfile',
      message: 'No disabled fallback profile is configured; disabled subscribers will rely on default disconnect.',
    });
  }

  // Advanced extra dictionary attributes — NEVER silently dropped!
  if (spec.extraAttributes && spec.extraAttributes.length > 0) {
    for (const extra of spec.extraAttributes) {
      const known = KNOWN_DICTIONARY_ATTRIBUTES.has(extra.attribute);
      wouldSend.push({
        vendor: extra.vendor ?? (known ? 'DICTIONARY' : 'UNKNOWN'),
        attribute: extra.attribute,
        value: extra.value,
        source: 'extraAttributes',
      });
      if (!known) {
        warnings.push({
          code: 'UNKNOWN_DICTIONARY_ATTRIBUTE',
          severity: 'WARNING',
          attribute: extra.attribute,
          message: `Unknown RADIUS dictionary attribute "${extra.attribute}" — included for visibility and NOT silently dropped. Verify vendor dictionary before Phase 4 deployment.`,
        });
      }
    }
  }

  const canonicalSpecJson = canonicalJson(spec);
  return {
    targetVendor,
    wouldSend,
    warnings,
    canonicalSpecJson,
    specChecksum: computeSpecChecksum(canonicalSpecJson),
  };
}

/* The globals foxy-wallet.js reads, for the type check (tests/types/tsconfig.json).
 * Declarations only: nothing here ships or runs. The libraries are typed as any,
 * because they are checked elsewhere (tools/vendor) and their shapes are theirs. */
interface Window {
  CashuTS: any;          // Web/cashu-ts.js
  qrcode: any;           // Web/qrcode.js
  FoxyWallet: any;       // this file's own export
  FoxyGate: any;         // Web/foxy-tor-gate.js
  FoxyI18n?: any;        // Web/foxy-i18n.js
  webkit: any;           // WKWebView's message handlers, present only in the app
  __foxyTestHooks?: boolean;  // set by tests/harness.js before the wallet loads; never in the app
  __foxyUptime: any;     // set by the native side: seconds up and a process marker
  __foxyCardHoldSecs?: number; // a Debug test build only: a shorter hold on a card's pieces; absent, thirty days
  __foxyRequestIdHosts?: string[]; // a Debug build's -FoxyRequestIdHosts: the test mints sent a request mark
  msCrypto: any;         // an old browser's name for crypto, never on iOS
}
declare var FoxyWallet: any;
/* The page's store (Web/foxy-store.js), loaded first by the shell: localStorage's own calls, and the one door a bridge
 * message leaves by. */
interface FoxyStorePage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
  keys(): string[];
  clear(): void;
  bytes(): number;
  cap(): number;
  wall(): number;
  settled(): Promise<void>;
  post(msg: any, opts?: { timeoutMs?: number }): void;
  isFree(action: string): boolean;
  onChange(fn: (what: any) => void): void;
  status(): any;
  _state(): any;
  readonly MODE: number;
  readonly REFUSED: string;
  readonly FREE: string[];
}
declare var FoxyStore: FoxyStorePage;

import {
  STORE_PRODUCTS,
  type IAdAdapter,
  type IStoreAdapter,
  type RewardedAdResult,
  type StoreProductId,
  type StoreProductSpec,
  type StorePurchaseResult,
} from '@aeroshuttle/shared';

/**
 * Local mock store adapter for M9 offline builds.
 * Swap directly with Google Play Billing v8 adapter in M10 without modifying UI/economy logic.
 */
export class MockLocalStoreAdapter implements IStoreAdapter {
  private readonly purchased = new Set<StoreProductId>();

  public listProducts(): readonly StoreProductSpec[] {
    return STORE_PRODUCTS;
  }

  public async purchase(productId: StoreProductId): Promise<StorePurchaseResult> {
    const spec = STORE_PRODUCTS.find((p) => p.id === productId);
    if (!spec) {
      return {
        ok: false,
        productId,
        isMock: true,
        message: '找不到指定商品',
      };
    }
    this.purchased.add(productId);
    return {
      ok: true,
      productId,
      isMock: true,
      message: `已完成測試購買（模擬）：${spec.title}（${spec.priceLabel}）`,
    };
  }

  public async restorePurchases(): Promise<StoreProductId[]> {
    return Array.from(this.purchased);
  }
}

export interface MockAdAdapterOptions {
  durationSec?: number;
  /** Override tick delay (ms) for fast deterministic unit tests */
  tickDelayMs?: number;
}

/**
 * Local mock rewarded ad adapter with a friendly 3-second countdown simulation.
 * Swap directly with AdMob adapter in M10.
 */
export class MockRewardedAdAdapter implements IAdAdapter {
  private readonly durationSec: number;
  private readonly tickDelayMs: number;

  constructor(opts: MockAdAdapterOptions = {}) {
    this.durationSec = opts.durationSec ?? 3;
    this.tickDelayMs = opts.tickDelayMs ?? 1000;
  }

  public async showRewardedAd(
    _placement: string,
    opts?: {
      removeAdsForever?: boolean;
      onTick?: (secondsLeft: number) => void;
    },
  ): Promise<RewardedAdResult> {
    if (opts?.removeAdsForever) {
      opts.onTick?.(0);
      return {
        ok: true,
        rewardGranted: true,
        skippedByNoAds: true,
        durationSec: 0,
        message: '已享有永久去廣告，獎勵直接發放！',
      };
    }

    for (let left = this.durationSec; left > 0; left--) {
      opts?.onTick?.(left);
      if (this.tickDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.tickDelayMs));
      }
    }
    opts?.onTick?.(0);
    return {
      ok: true,
      rewardGranted: true,
      skippedByNoAds: false,
      durationSec: this.durationSec,
      message: '試用獎勵已發放（模擬廣告完成）！',
    };
  }
}

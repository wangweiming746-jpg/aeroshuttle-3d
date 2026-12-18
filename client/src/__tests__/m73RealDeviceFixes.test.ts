import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeHitAcousticProfile } from '../audio/SpatialAudioEngine.js';
import { AppLifecycleManager, type LifecycleEventSource } from '../platform/AppLifecycleManager.js';
import { CameraRig } from '../scene/cameraRig.js';
import { buildBwfArena } from '../scene/courtBuilder.js';
import { FirstPersonRacketViewmodel } from '../scene/FirstPersonRacketViewmodel.js';
import { createPlayerAvatar } from '../scene/playerAvatar.js';
import {
  type ActiveModal,
  deriveCanRenderChargeBar,
  deriveHudVisibility,
} from '../utils/hudState.js';
import { ToastController } from '../utils/toastManager.js';

function createFakeEmitter(initialHidden = false): LifecycleEventSource & {
  dispatch: (type: string) => void;
} {
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  return {
    hidden: initialHidden,
    addEventListener(type, fn) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      const set = listeners.get(type);
      if (!set) return;
      for (const fn of set) {
        if (typeof fn === 'function') {
          fn(new Event(type));
        } else {
          fn.handleEvent(new Event(type));
        }
      }
    },
  };
}

describe('M7.3 Six Real-Device Root Fixes Verification', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Test 1: Enforces strict UI modal exclusivity (zero overlap with scoreboard, stage banner, charge bar, or touch controls)', () => {
    const blockingModals: ActiveModal[] = [
      'LOBBY',
      'MODE_SELECT',
      'ROOM_PANEL',
      'PAUSE',
      'SETTINGS',
      'HAWKEYE_RESULT',
      'MATCH_END',
    ];

    for (const modal of blockingModals) {
      const vis = deriveHudVisibility(modal);
      expect(vis.showTopScoreboard).toBe(false);
      expect(vis.showStageBanner).toBe(false);
      expect(vis.showTouchOverlay).toBe(false);
      expect(vis.showModalBackdrop).toBe(true);
      expect(
        deriveCanRenderChargeBar({
          isCharging: true,
          isPaused: false,
          activeModal: modal,
          matchPhase: 'IN_RALLY',
        }),
      ).toBe(false);
    }

    const activeVis = deriveHudVisibility(null);
    expect(activeVis).toEqual({
      showTopScoreboard: true,
      showStageBanner: true,
      showTouchOverlay: true,
      showModalBackdrop: false,
    });
    expect(
      deriveCanRenderChargeBar({
        isCharging: true,
        isPaused: false,
        activeModal: null,
        matchPhase: 'IN_RALLY',
      }),
    ).toBe(true);
  });

  it('Test 2: Hard-clamps FIRST_PERSON pitch <= +20 deg on y=8.2m lob, keeps net & court grounded, hides full local rig, and positions touch pure-racket viewmodel cleanly', () => {
    for (const vp of [
      { label: 'desktop', w: 1280, h: 720, mobile: false },
      { label: 'mobile', w: 915, h: 412, mobile: true },
    ]) {
      const rig = new CameraRig(null, vp.w / vp.h);
      rig.resize(vp.w, vp.h);
      rig.setMobileMode(vp.mobile);
      rig.setFacingSign(1);
      rig.setMode('first_person');

      for (let i = 0; i < 90; i++) {
        rig.updateSmart(1 / 60, {
          shuttlePos: { x: 0.3, y: 8.2, z: 1.4 },
          playerPos: { x: 0, y: 0, z: -3.8 },
          aimTarget: { x: 0, y: 0, z: 4.5 },
          timeToLandSec: 0.72,
        });
      }

      const pitchDeg = rig.getPitchDeg();
      expect(pitchDeg, `${vp.label} pitch <= 20`).toBeLessThanOrEqual(20.01);
      expect(pitchDeg, `${vp.label} pitch >= -14`).toBeGreaterThanOrEqual(-14.01);

      rig.camera.updateMatrixWorld();
      const netTop = new THREE.Vector3(0, 1.524, 0).project(rig.camera);
      const oppBase = new THREE.Vector3(0, 0, 6.7).project(rig.camera);

      expect(netTop.y, `${vp.label} net top lower half`).toBeLessThan(0);
      expect(netTop.y, `${vp.label} net top inside bottom`).toBeGreaterThanOrEqual(-1.0);
      expect(oppBase.y, `${vp.label} opp baseline inside lower half`).toBeLessThan(0);
      expect(oppBase.y, `${vp.label} opp baseline inside bottom`).toBeGreaterThanOrEqual(-1.0);

      const telem = rig.getTelemetry();
      expect(telem.overheadIndicator?.visible).toBe(true);
      expect(telem.overheadIndicator?.heightM).toBeCloseTo(8.2, 2);

      console.info(
        `[M7.3 Test 2 ${vp.label}] pitch=${pitchDeg.toFixed(2)}deg, fov=${telem.fovDeg.toFixed(1)}deg, netNdcY=${netTop.y.toFixed(3)}, farBaseNdcY=${oppBase.y.toFixed(3)}`,
      );
      rig.dispose();
    }

    // Whole local character root group must be hidden in first-person (zero sleeve/shoulder clipping)
    const avatar = createPlayerAvatar({
      jerseyColor: 0x2563eb,
      shortsColor: 0x0f172a,
      accentColor: 0x60a5fa,
      roleTag: '你 A1',
    });
    avatar.setFirstPersonVisibility?.(true);
    expect(avatar.root.visible).toBe(false);
    expect(avatar.isHeadAndTorsoVisible?.()).toBe(false);
    avatar.setFirstPersonVisibility?.(false);
    expect(avatar.root.visible).toBe(true);
    avatar.dispose();

    // Pure camera-local racket Viewmodel scales down to 0.68x & shifts safe in touch mode
    const cam = new THREE.PerspectiveCamera(54, 915 / 412, 0.05, 140);
    const vm = new FirstPersonRacketViewmodel(cam);
    vm.setMode('racket');
    vm.update(1 / 60, {
      visible: true,
      isTouchMode: true,
      isCharging: false,
      chargeLevel: 0,
      swingTimer: 0,
      isSweetFlash: false,
    });
    const snapTouch = vm.getAnchorSnapshot();
    expect(snapTouch.visible).toBe(true);
    expect(snapTouch.scale).toBeCloseTo(0.68, 2);
    // M7.7 P0-1: standby racket stays cleanly in bottom-right safe corner outside central 60% viewport
    expect(snapTouch.position.x).toBeGreaterThanOrEqual(0.4);
    expect(snapTouch.position.z).toBeCloseTo(-0.68, 2);

    vm.setMode('clean');
    vm.update(1 / 60, {
      visible: true,
      isTouchMode: false,
      isCharging: false,
      chargeLevel: 0,
      swingTimer: 0,
      isSweetFlash: false,
    });
    expect(vm.getAnchorSnapshot().visible).toBe(false);
    vm.setMode('racket');
    vm.dispose();
  });

  it('Test 3: AppLifecycleManager auto-pauses offline match, cancels charge, suspends audio on background, and arms dt=0 on foreground', () => {
    const fakeDoc = createFakeEmitter(false);
    const fakeWin = createFakeEmitter(false);

    let isPaused = false;
    let isCharging = true;
    let activeModal: ActiveModal = null;
    let audioSuspended = false;
    let needsDeltaReset = false;

    const mgr = new AppLifecycleManager({
      doc: fakeDoc,
      win: fakeWin,
      registerCapacitorAppState: () => () => {},
      onBackground: () => {
        isPaused = true;
        isCharging = false;
        activeModal = 'PAUSE';
        audioSuspended = true;
      },
      onForeground: () => {
        needsDeltaReset = true;
      },
    });

    // Simulate mobile browser switching away
    fakeDoc.hidden = true;
    fakeDoc.dispatch('visibilitychange');
    expect(isPaused).toBe(true);
    expect(activeModal).toBe('PAUSE');
    expect(isCharging).toBe(false);
    expect(audioSuspended).toBe(true);
    expect(
      deriveCanRenderChargeBar({
        isCharging,
        isPaused,
        activeModal,
        matchPhase: 'IN_RALLY',
      }),
    ).toBe(false);

    // Return to foreground: dt reset is armed, game stays cleanly paused until manual resume
    fakeDoc.hidden = false;
    fakeDoc.dispatch('visibilitychange');
    expect(needsDeltaReset).toBe(true);
    expect(isPaused).toBe(true);
    expect(activeModal).toBe('PAUSE');

    // Also verify pagehide path directly
    isPaused = false;
    activeModal = null;
    fakeWin.dispatch('pagehide');
    expect(isPaused).toBe(true);
    expect(activeModal).toBe('PAUSE');

    mgr.dispose();
  });

  it('Test 4: Eliminates charge-bar residue across POINT_SCORED / MATCH_OVER / PAUSE and enforces single 1.8 s Toast slot', () => {
    expect(
      deriveCanRenderChargeBar({
        isCharging: true,
        isPaused: false,
        activeModal: null,
        matchPhase: 'POINT_SCORED',
      }),
    ).toBe(false);
    expect(
      deriveCanRenderChargeBar({
        isCharging: true,
        isPaused: false,
        activeModal: null,
        matchPhase: 'HAWKEYE_REPLAY',
      }),
    ).toBe(false);
    expect(
      deriveCanRenderChargeBar({
        isCharging: true,
        isPaused: false,
        activeModal: 'MATCH_END',
        matchPhase: 'MATCH_OVER',
      }),
    ).toBe(false);
    expect(
      deriveCanRenderChargeBar({
        isCharging: true,
        isPaused: true,
        activeModal: null,
        matchPhase: 'IN_RALLY',
      }),
    ).toBe(false);

    vi.useFakeTimers();
    const seen: Array<string | null> = [];
    const toast = new ToastController(1800);
    toast.subscribe((msg) => {
      seen.push(msg ? msg.text : null);
    });

    toast.show('提示 1', 'info');
    toast.show('提示 2', 'warning');
    toast.show('提示 3（最新）', 'success');
    expect(toast.getCurrent()?.text).toBe('提示 3（最新）');

    vi.advanceTimersByTime(1700);
    expect(toast.getCurrent()?.text).toBe('提示 3（最新）');
    vi.advanceTimersByTime(150);
    expect(toast.getCurrent()).toBeNull();
    toast.dispose();
  });

  it('Test 5: Verifies main-path indoor badminton hall (non-black #162033, FogExp2, bleachers InstancedMesh, LEDs) & 4-layer hit acoustic contrast', () => {
    const scene = new THREE.Scene();
    const arena = buildBwfArena(scene);

    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect((scene.background as THREE.Color).getHex()).toBe(0x162033);
    expect(scene.fog).toBeInstanceOf(THREE.FogExp2);

    const floor = scene.getObjectByName('arena_maple_floor');
    const aBoards = scene.getObjectByName('arena_a_boards');
    const walls = scene.getObjectByName('arena_walls');
    const seats = scene.getObjectByName('arena_seats_instanced') as THREE.InstancedMesh | undefined;
    const leds = scene.getObjectByName('arena_led_lights');

    expect(floor).toBeDefined();
    expect(aBoards).toBeDefined();
    expect(walls).toBeDefined();
    expect(seats).toBeInstanceOf(THREE.InstancedMesh);
    expect(seats!.count).toBeGreaterThanOrEqual(100);
    expect(leds).toBeDefined();

    // 4-Layer audio contrast: SMASH vs NET_SHOT vs FRAME_HIT
    const smashProf = computeHitAcousticProfile('sweet_spot', 105, 'smash');
    const netProf = computeHitAcousticProfile('sweet_spot', 10, 'net_drop');
    const frameProf = computeHitAcousticProfile('frame_hit', 40, 'clear');

    expect(smashProf.crackGain).toBeGreaterThan(netProf.crackGain * 2.5);
    expect(smashProf.corkGain).toBeGreaterThan(netProf.corkGain * 2.5);
    expect(smashProf.whooshGain).toBeGreaterThan(netProf.whooshGain * 3.0);
    expect(smashProf.reverbSendGain).toBeGreaterThan(netProf.reverbSendGain);
    expect(frameProf.pingStartHz).toBeGreaterThan(2000);
    expect(frameProf.crackQ).toBeGreaterThan(6);

    console.info(
      `[M7.3 Test 5] bg=0x${(scene.background as THREE.Color).getHexString()}, seats=${seats!.count}, smashCrack=${smashProf.crackGain.toFixed(2)} vs netCrack=${netProf.crackGain.toFixed(2)}, whoosh=${smashProf.whooshGain.toFixed(2)} vs ${netProf.whooshGain.toFixed(2)}`,
    );

    arena.dispose();
  });
});

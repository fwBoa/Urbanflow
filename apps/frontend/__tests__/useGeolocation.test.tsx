import { act, renderHook } from "@testing-library/react";
import { useGeolocation } from "@/hooks/useGeolocation";

type Ok = (p: { coords: Record<string, number | null>; timestamp: number }) => void;
type Ko = (e: { code: number; PERMISSION_DENIED: number }) => void;
interface Call {
  ok: Ok;
  ko: Ko;
  precise: boolean;
}

const BESSANCOURT = { latitude: 49.0353, longitude: 2.2103 };
let calls: Call[];
let permission: string;

const answer = (call: Call, lat: number, lon: number, accuracy: number) =>
  act(() =>
    call.ok({
      coords: { latitude: lat, longitude: lon, accuracy, heading: null, speed: null },
      timestamp: Date.now(),
    }),
  );
const mount = async (options?: { approximate?: boolean }) => {
  const view = renderHook(() => useGeolocation(options));
  await act(async () => {});
  return view;
};
const consent = (geoloc: boolean) =>
  localStorage.setItem("urbanflow_consent", JSON.stringify({ geoloc, date: "2026-12-01", version: "1.0" }));

describe("useGeolocation", () => {
  let now = new Date("2026-12-31T20:00:00Z").getTime();

  beforeEach(() => {
    // Chaque essai commence longtemps après le précédent : aucune position récente.
    now += 60 * 60_000;
    jest.useFakeTimers({ now });
    calls = [];
    permission = "granted";
    consent(true);
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: Ok, ko: Ko, o: PositionOptions) =>
          calls.push({ ok, ko, precise: o.enableHighAccuracy === true }),
        watchPosition: () => 1,
        clearWatch: () => {},
      },
    });
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: permission }) },
    });
  });
  afterEach(() => jest.useRealTimers());

  it("montre la position approximative, puis l'affine", async () => {
    const { result } = await mount({ approximate: true });
    expect(result.current.pending).toBe(true);
    const [quick, gps] = calls;
    expect([quick.precise, gps.precise]).toEqual([false, true]);

    answer(quick, BESSANCOURT.latitude, BESSANCOURT.longitude, 80);
    expect(result.current).toMatchObject({ lat: 49.0353, pending: false, loading: true });

    answer(gps, 49.04, 2.215, 10);
    expect(result.current).toMatchObject({ lat: 49.04, lon: 2.215, accuracy: 10, loading: false });
  });

  it("garde le même point quand le GPS confirme à quelques mètres", async () => {
    const { result } = await mount({ approximate: true });
    answer(calls[0], BESSANCOURT.latitude, BESSANCOURT.longitude, 80);
    answer(calls[1], BESSANCOURT.latitude + 0.0001, BESSANCOURT.longitude, 10);
    expect(result.current).toMatchObject({ lat: 49.0353, accuracy: 10 });
  });

  it("ignore une position trop vague et celle qui arrive après le GPS", async () => {
    const { result } = await mount({ approximate: true });
    answer(calls[0], 48.85, 2.35, 20_000);
    expect(result.current.lat).toBeNull();
    answer(calls[1], BESSANCOURT.latitude, BESSANCOURT.longitude, 10);
    answer(calls[0], 48.85, 2.35, 100);
    expect(result.current.lat).toBe(49.0353);
  });

  it("ne demande que la position précise par défaut", async () => {
    await mount();
    expect(calls.map((c) => c.precise)).toEqual([true]);
  });

  it("reprend la position récente sur l'écran suivant, même si Safari dit « prompt »", async () => {
    const first = await mount();
    answer(calls[0], BESSANCOURT.latitude, BESSANCOURT.longitude, 10);
    first.unmount();

    permission = "prompt";
    const { result } = await mount();
    expect(result.current).toMatchObject({ lat: 49.0353, pending: false });
    expect(calls).toHaveLength(2);
  });

  it("oublie la position après deux minutes ou si l'accord est retiré", async () => {
    const first = await mount();
    answer(calls[0], BESSANCOURT.latitude, BESSANCOURT.longitude, 10);
    first.unmount();

    consent(false);
    const refused = await mount();
    expect(refused.result.current).toMatchObject({ lat: null, pending: false });
    refused.unmount();

    consent(true);
    jest.setSystemTime(now + 3 * 60_000);
    expect((await mount()).result.current.lat).toBeNull();
  });

  it("n'attend pas sans fin : ni autorisation, ni GPS muet", async () => {
    permission = "prompt";
    const waiting = await mount();
    expect(waiting.result.current).toMatchObject({ lat: null, pending: false });
    expect(calls).toHaveLength(0);
    waiting.unmount();

    permission = "granted";
    const { result } = await mount();
    expect(result.current.pending).toBe(true);
    act(() => jest.advanceTimersByTime(4000));
    expect(result.current).toMatchObject({ lat: null, pending: false, loading: true });
  });

  it("ne signale pas d'erreur si la position approximative est déjà affichée", async () => {
    const { result } = await mount({ approximate: true });
    answer(calls[0], BESSANCOURT.latitude, BESSANCOURT.longitude, 80);
    act(() => calls[1].ko({ code: 3, PERMISSION_DENIED: 1 }));
    expect(result.current).toMatchObject({ lat: 49.0353, error: null, loading: false });
  });
});

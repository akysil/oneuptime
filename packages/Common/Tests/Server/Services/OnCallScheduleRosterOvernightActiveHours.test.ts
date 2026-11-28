import OnCallDutyPolicyScheduleService from "../../../Server/Services/OnCallDutyPolicyScheduleService";
import logger from "../../../Server/Utils/Logger";
import OneUptimeDate from "../../../Types/Date";
import EventInterval from "../../../Types/Events/EventInterval";
import ObjectID from "../../../Types/ObjectID";
import {
  at,
  dailyRestriction,
  rotation,
} from "../../Types/OnCallDutyPolicy/CalendarFeedTestFixtures";
import {
  FakeDb,
  emptyDb,
  installFakeDb,
  makeLayer,
  makeLayerUser,
  makeSchedule,
  makeUser,
  oid,
} from "../Utils/OnCall/OnCallResolverTestHarness";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

/*
 * The stored roster of a layer whose active hours run overnight (#11268).
 *
 * Active hours from 17:00 to 07:00 cover one night as two segments, split at
 * midnight. The roster took its hand-off from the first of them, so the
 * "You are now on-call" email said the shift ends at 23:59 the same day
 * while the Schedule Timeline showed 07:00 the next morning.
 *
 * Ben and Ana take turns of a week in Europe/Warsaw, Ben from Monday 16
 * November 2026 at 17:00 and Ana from Monday 23 November, on call from
 * 17:00 to 07:00 each night. The moments asked about are in the past: the
 * roster tells a current shift from an upcoming one by the real clock.
 */

const PROJECT: string = "0e310000-0000-4000-8000-000000000001";
const SCHEDULE: string = "0e310000-0000-4000-8000-000000000002";
const LAYER: string = "0e310000-0000-4000-8000-000000000003";
const ANA: string = "0e310000-0000-4000-8000-0000000000a1";
const BEN: string = "0e310000-0000-4000-8000-0000000000b1";

const TIMEZONE: string = "Europe/Warsaw";

interface Roster {
  currentUserId: string | null;
  rosterStartAt: string | null;
  handOffTimeAt: string | null;
  nextUserId: string | null;
  nextRosterStartAt: string | null;
  nextHandOffTimeAt: string | null;
}

async function rosterAt(now: Date): Promise<Roster> {
  jest.spyOn(OneUptimeDate, "getCurrentDate").mockReturnValue(now);

  const roster: {
    currentUserId: ObjectID | null;
    rosterStartAt: Date | null;
    handOffTimeAt: Date | null;
    nextUserId: ObjectID | null;
    nextRosterStartAt: Date | null;
    nextHandOffTimeAt: Date | null;
  } =
    await OnCallDutyPolicyScheduleService.getCurrrentUserIdAndHandoffTimeInSchedule(
      oid(SCHEDULE),
    );

  return {
    currentUserId: roster.currentUserId?.toString() || null,
    rosterStartAt: roster.rosterStartAt?.toISOString() || null,
    handOffTimeAt: roster.handOffTimeAt?.toISOString() || null,
    nextUserId: roster.nextUserId?.toString() || null,
    nextRosterStartAt: roster.nextRosterStartAt?.toISOString() || null,
    nextHandOffTimeAt: roster.nextHandOffTimeAt?.toISOString() || null,
  };
}

let db: FakeDb;

beforeEach(() => {
  db = emptyDb();

  db.schedules.push(
    makeSchedule({
      id: SCHEDULE,
      projectId: PROJECT,
      name: "Nights",
      timezone: TIMEZONE,
    }),
  );
  db.layers.push(
    makeLayer({
      id: LAYER,
      scheduleId: SCHEDULE,
      projectId: PROJECT,
      name: "Layer 1",
      // Monday 16 November 2026, 17:00 in Warsaw.
      startsAt: at("2026-11-16T16:00:00Z"),
      handOffTime: at("2026-11-16T16:00:00Z"),
      rotation: rotation(EventInterval.Week, 1),
      restrictionTimes: dailyRestriction("17:00", "07:00", TIMEZONE),
    }),
  );

  for (const [index, userId] of [BEN, ANA].entries()) {
    db.layerUsers.push(
      makeLayerUser({
        id: `0e310000-0000-4000-8000-00000000010${index}`,
        scheduleId: SCHEDULE,
        layerId: LAYER,
        projectId: PROJECT,
        userId,
        order: index + 1,
      }),
    );
  }

  db.users.push(
    makeUser({ id: ANA, name: "Ana Nowak", timezone: TIMEZONE }),
    makeUser({ id: BEN, name: "Ben Kowalski", timezone: TIMEZONE }),
  );

  installFakeDb(db);

  for (const level of ["debug", "info", "warn"] as const) {
    jest.spyOn(logger, level).mockImplementation(() => {
      return undefined as never;
    });
  }
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("The roster of overnight active hours (17:00 to 07:00)", () => {
  test("a shift that starts at 17:00 ends at 07:00 the next morning, not at midnight", async () => {
    // Thursday 26 November 2026, a moment after 17:00 in Warsaw.
    const roster: Roster = await rosterAt(at("2026-11-26T16:00:30Z"));

    expect(roster.currentUserId).toBe(ANA);
    expect(roster.rosterStartAt).toBe("2026-11-26T16:00:00.000Z");
    // Friday 27 November, 07:00 in Warsaw.
    expect(roster.handOffTimeAt).toBe("2026-11-27T06:00:00.000Z");
    // Up next: Ana's next night, Friday 17:00 to Saturday 07:00.
    expect(roster.nextUserId).toBe(ANA);
    expect(roster.nextRosterStartAt).toBe("2026-11-27T16:00:00.000Z");
    expect(roster.nextHandOffTimeAt).toBe("2026-11-28T06:00:00.000Z");
  });

  test("after midnight the same night still ends at 07:00", async () => {
    // Friday 27 November 2026, 00:30 in Warsaw.
    const roster: Roster = await rosterAt(at("2026-11-26T23:30:00Z"));

    expect(roster.currentUserId).toBe(ANA);
    expect(roster.handOffTimeAt).toBe("2026-11-27T06:00:00.000Z");
    expect(roster.nextUserId).toBe(ANA);
    expect(roster.nextRosterStartAt).toBe("2026-11-27T16:00:00.000Z");
  });

  test("the last night of a turn ends at 07:00, and the next person is the one who takes over", async () => {
    // Sunday 22 November 2026, 17:30 in Warsaw: Ben's last night.
    const roster: Roster = await rosterAt(at("2026-11-22T16:30:00Z"));

    expect(roster.currentUserId).toBe(BEN);
    // Monday 23 November, 07:00 in Warsaw.
    expect(roster.handOffTimeAt).toBe("2026-11-23T06:00:00.000Z");
    // Ana's turn starts on Monday at 17:00 and her first night ends at 07:00.
    expect(roster.nextUserId).toBe(ANA);
    // A new turn starts a second after the hand-off (the engine's seam).
    expect(roster.nextRosterStartAt).toBe("2026-11-23T16:00:01.000Z");
    expect(roster.nextHandOffTimeAt).toBe("2026-11-24T06:00:00.000Z");
  });
});

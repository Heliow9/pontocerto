import { pool } from "../db/pool.js";
import type { PoolConnection } from "mysql2/promise";
import {
  datesBetween,
  dateTimeMinutes,
  onlyTime,
  weekdayOf,
} from "../utils/date.js";
import { BRASILIA_NOW_SQL } from "../utils/db-time.js";

type EmployeeRow = {
  id: number;
  company_id: number;
  work_schedule_id: number | null;
  auto_deduct_scheduled_break: number;
};

type ScheduleRow = {
  id: number;
  tolerance_late_minutes: number;
  tolerance_overtime_minutes: number;
};

type ScheduleDayRow = {
  work_schedule_id: number;
  weekday: number;
  is_day_off: number;
  expected_minutes: number;
  entry_1?: string | null;
  exit_1?: string | null;
  entry_2?: string | null;
  exit_2?: string | null;
};

type TimeEntryRow = {
  id: number;
  employee_id: number;
  registered_at: string;
  manually_adjusted: number;
  entry_type?: string;
  source?: string;
  scheduled_work_date?: string | null;
};

type HolidayRow = {
  company_id: number | null;
  holiday_date: string;
  name: string;
};

type AbsenceRow = {
  employee_id: number;
  start_date: string;
  end_date: string;
  type: string;
  reason: string | null;
  start_time?: string | null;
  end_time?: string | null;
};

const absenceStatusMap: Record<string, string> = {
  ATESTADO: "ATESTADO",
  FERIAS: "FERIAS",
  AFASTAMENTO: "AFASTAMENTO",
  LICENCA: "LICENCA",
  ABONO: "ABONO",
  OUTRO: "ABONO",
};

export function pairWorkedMinutes(entries: TimeEntryRow[]): number {
  const timestampMinutes=(value:string)=>Date.parse(`${value.slice(0,10)}T00:00:00Z`)/60000+dateTimeMinutes(value);
  const typePriority: Record<string, number> = {
    CLOCK_IN: 0,
    BREAK_OUT: 1,
    BREAK_IN: 2,
    CLOCK_OUT: 3,
    OTHER: 4,
  };
  const ordered = [...entries].sort((a, b) => {
    const byTime = timestampMinutes(a.registered_at) - timestampMinutes(b.registered_at);
    if (byTime) return byTime;
    const byType = (typePriority[a.entry_type || "OTHER"] ?? 9) - (typePriority[b.entry_type || "OTHER"] ?? 9);
    if (byType) return byType;
    return Number(a.id || 0) - Number(b.id || 0);
  });
  let total = 0;
  if (ordered.every((e) => e.entry_type && e.entry_type !== "OTHER")) {
    let open: TimeEntryRow | null = null;
    for (const entry of ordered) {
      if (entry.entry_type === "CLOCK_IN" || entry.entry_type === "BREAK_IN") {
        if (!open) open = entry;
      } else if (
        open &&
        (entry.entry_type === "CLOCK_OUT" || entry.entry_type === "BREAK_OUT")
      ) {
        total += Math.max(
          0,
          timestampMinutes(entry.registered_at) -
            timestampMinutes(open.registered_at),
        );
        open = null;
      }
    }
    return total;
  }
  for (let i = 0; i + 1 < ordered.length; i += 2) {
    const start = timestampMinutes(ordered[i].registered_at);
    const end = timestampMinutes(ordered[i + 1].registered_at);
    if (end >= start) total += end - start;
  }
  return total;
}

function clockMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

type ClockInterval = { start: number; end: number };

function mergeClockIntervals(intervals: ClockInterval[]): ClockInterval[] {
  const ordered = intervals
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: ClockInterval[] = [];
  for (const interval of ordered) {
    const previous = merged[merged.length - 1];
    if (!previous || interval.start > previous.end)
      merged.push({ ...interval });
    else previous.end = Math.max(previous.end, interval.end);
  }
  return merged;
}

export function declarationCreditMinutes(
  day: {
    entry_1?: string | null;
    exit_1?: string | null;
    entry_2?: string | null;
    exit_2?: string | null;
  },
  declarations: Array<{ start_time?: string | null; end_time?: string | null }>,
  deficitMinutes: number,
): number {
  if (deficitMinutes <= 0) return 0;
  const interval = (startValue?: string | null, endValue?: string | null) => {
    const start = clockMinutes(startValue), end = clockMinutes(endValue);
    return start !== null && end !== null && end > start ? { start, end } : null;
  };
  const scheduled = mergeClockIntervals([
    interval(day.entry_1, day.exit_1),
    interval(day.entry_2, day.exit_2),
  ].filter((value): value is ClockInterval => Boolean(value)));
  const declared = mergeClockIntervals(declarations
    .map((item) => interval(item.start_time, item.end_time))
    .filter((value): value is ClockInterval => Boolean(value)));
  let covered = 0;
  for (const declaration of declared)
    for (const segment of scheduled)
      covered += Math.max(0, Math.min(declaration.end, segment.end) - Math.max(declaration.start, segment.start));
  return Math.min(Math.max(0, deficitMinutes), covered);
}

export function fullDayExcusedMinutes(expectedMinutes: number, workedMinutes: number): number {
  return Math.max(0, expectedMinutes - Math.min(expectedMinutes, workedMinutes));
}

export function attendanceMetrics(
  expectedMinutes: number,
  workedMinutes: number,
  excusedMinutes: number,
  lateToleranceMinutes: number,
  overtimeToleranceMinutes: number,
): { normalMinutes: number; overtimeMinutes: number; lateMinutes: number } {
  const shortage = Math.max(
    0,
    expectedMinutes - workedMinutes - excusedMinutes,
  );
  const overage = Math.max(0, workedMinutes - expectedMinutes);
  return {
    normalMinutes: Math.min(workedMinutes, expectedMinutes),
    overtimeMinutes: overage > overtimeToleranceMinutes ? overage : 0,
    lateMinutes: shortage > lateToleranceMinutes ? shortage : 0,
  };
}

export function scheduledBreakMinutes(day: { exit_1?: string | null; entry_2?: string | null }): number {
  const start = clockMinutes(day.exit_1), end = clockMinutes(day.entry_2);
  if (start === null || end === null) return 0;
  const duration = (end - start + 1440) % 1440;
  return duration > 0 && duration <= 720 ? duration : 0;
}

export function adjustWorkedMinutesForScheduledBreak(
  entries: TimeEntryRow[],
  day: { entry_1?: string | null; exit_1?: string | null; entry_2?: string | null },
  enabled: boolean,
): { workedMinutes: number; deductedMinutes: number } {
  const raw = pairWorkedMinutes(entries);
  const [first, last] = [...entries].sort((a, b) => a.registered_at.localeCompare(b.registered_at));
  if (!enabled || entries.length !== 2 || !raw ||
      (first.entry_type && !["CLOCK_IN", "OTHER"].includes(first.entry_type)) ||
      (last.entry_type && !["CLOCK_OUT", "OTHER"].includes(last.entry_type) &&
        !(last.source === "CONTROL_ID" && last.entry_type === "BREAK_OUT")))
    return { workedMinutes: raw, deductedMinutes: 0 };
  const duration = scheduledBreakMinutes(day);
  const breakClock = clockMinutes(day.exit_1);
  if (!duration || breakClock === null)
    return { workedMinutes: raw, deductedMinutes: 0 };
  const workDate = first.scheduled_work_date || first.registered_at.slice(0, 10);
  const offset = (Date.parse(first.registered_at.slice(0, 10)) - Date.parse(workDate)) / 60000;
  const workStart = offset + dateTimeMinutes(first.registered_at);
  const shiftStart = clockMinutes(day.entry_1);
  const breakStart = breakClock + (shiftStart !== null && breakClock < shiftStart ? 1440 : 0);
  const deductedMinutes = Math.max(
    0,
    Math.min(workStart + raw, breakStart + duration) - Math.max(workStart, breakStart),
  );
  return { workedMinutes: raw - deductedMinutes, deductedMinutes };
}

export function applyOvertimeOverride(
  values: { overtimeMinutes: number; lateMinutes: number; absenceMinutes: number },
  ignored: boolean,
): { overtimeMinutes: number; timeBankMinutes: number } {
  const overtimeMinutes = ignored ? 0 : values.overtimeMinutes;
  return {
    overtimeMinutes,
    timeBankMinutes: overtimeMinutes - values.lateMinutes - values.absenceMinutes,
  };
}

function dateInRange(date: string, start: string, end: string): boolean {
  return date >= start.slice(0, 10) && date <= end.slice(0, 10);
}

export async function processPeriod(params: {
  tenantId: number;
  start: string;
  end: string;
  employeeId?: number;
  employeeIds?: number[];
  historical?: boolean;
}, db: Pick<PoolConnection, "query"> = pool) {
  const {
    tenantId,
    start,
    end,
    employeeId,
    employeeIds: selectedEmployeeIds,
  } = params;
  if (selectedEmployeeIds && !selectedEmployeeIds.length)
    return { processed: 0, employees: 0, days: 0 };

  const employeeFilter = employeeId ? "AND id=?" : selectedEmployeeIds
    ? `AND id IN (${selectedEmployeeIds.map(() => "?").join(",")})` : "";
  const employeeParams = employeeId
    ? [tenantId, employeeId]
    : selectedEmployeeIds
      ? [tenantId, ...selectedEmployeeIds]
      : [tenantId];
  const [employeeRows] = await db.query<any[]>(
    `SELECT id, company_id, work_schedule_id, auto_deduct_scheduled_break, active, admission_date
       FROM employees WHERE tenant_id=? ${params.historical ? "" : "AND active=1"} ${employeeFilter}`,
    employeeParams,
  );

  if (employeeId && employeeRows.length === 0) {
    throw new Error("Funcionário não encontrado neste tenant.");
  }

  const scheduleIds = [
    ...new Set(employeeRows.map((e) => e.work_schedule_id).filter(Boolean)),
  ] as number[];
  const scheduleById = new Map<number, ScheduleRow>();
  const dayByScheduleWeekday = new Map<string, ScheduleDayRow>();

  if (scheduleIds.length) {
    const placeholders = scheduleIds.map(() => "?").join(",");
    const [schedules] = await db.query<any[]>(
      `SELECT id, tolerance_late_minutes, tolerance_overtime_minutes
         FROM work_schedules
        WHERE tenant_id = ? AND id IN (${placeholders})`,
      [tenantId, ...scheduleIds],
    );
    for (const row of schedules) scheduleById.set(row.id, row);

    const [days] = await db.query<any[]>(
      `SELECT work_schedule_id, weekday, is_day_off, expected_minutes, entry_1, exit_1, entry_2, exit_2
         FROM work_schedule_days
        WHERE tenant_id = ? AND work_schedule_id IN (${placeholders})`,
      [tenantId, ...scheduleIds],
    );
    for (const row of days)
      dayByScheduleWeekday.set(`${row.work_schedule_id}:${row.weekday}`, row);
  }

  const employeeIds = employeeRows.map((e) => e.id);
  const entriesByEmployeeDate = new Map<string, TimeEntryRow[]>();
  const overtimeOverrides = new Map<string, string>();
  if (employeeIds.length) {
    const placeholders = employeeIds.map(() => "?").join(",");
    const [entries] = await db.query<any[]>(
      `SELECT id, employee_id, registered_at, manually_adjusted, entry_type, scheduled_work_date, source
         FROM time_entries
        WHERE tenant_id = ?
          AND employee_id IN (${placeholders})
          AND COALESCE(scheduled_work_date,DATE(registered_at)) BETWEEN ? AND ?
        ORDER BY employee_id, registered_at`,
      [tenantId, ...employeeIds, start, end],
    );
    for (const entry of entries) {
      const date = (entry.scheduled_work_date || entry.registered_at).slice(
        0,
        10,
      );
      const key = `${entry.employee_id}:${date}`;
      const list = entriesByEmployeeDate.get(key) || [];
      list.push(entry);
      entriesByEmployeeDate.set(key, list);
    }
    const [overrides] = await db.query<any[]>(
      `SELECT employee_id,work_date,reason
         FROM employee_overtime_overrides
        WHERE tenant_id=? AND active=1 AND override_type='IGNORE_OVERTIME'
          AND employee_id IN (${placeholders}) AND work_date BETWEEN ? AND ?`,
      [tenantId, ...employeeIds, start, end],
    );
    for (const row of overrides)
      overtimeOverrides.set(`${row.employee_id}:${String(row.work_date).slice(0, 10)}`, row.reason);
  }

  const [holidays] = await db.query<any[]>(
    `SELECT company_id, holiday_date, name
       FROM holidays
      WHERE tenant_id = ? AND holiday_date BETWEEN ? AND ?`,
    [tenantId, start, end],
  );

  const [absences] = await db.query<any[]>(
    `SELECT employee_id, start_date, end_date, type, reason, start_time, end_time
       FROM absences
      WHERE tenant_id = ?
        AND status = 'APPROVED'
        AND start_date <= ? AND end_date >= ?`,
    [tenantId, end, start],
  );

  const days = datesBetween(start, end);
  let processed = 0;

  for (const employee of employeeRows) {
    const schedule = employee.work_schedule_id
      ? scheduleById.get(employee.work_schedule_id)
      : undefined;

    for (const date of days) {
      const weekday = weekdayOf(date);
      const scheduleDay = employee.work_schedule_id
        ? dayByScheduleWeekday.get(`${employee.work_schedule_id}:${weekday}`)
        : undefined;
      const entries = entriesByEmployeeDate.get(`${employee.id}:${date}`) || [];
      if (params.historical && !entries.length &&
          (!employee.active || (employee.admission_date && date < employee.admission_date)))
        continue;
      const pointsText = entries
        .map(
          (entry) =>
            `${onlyTime(entry.registered_at)}${entry.manually_adjusted ? "*" : ""}`,
        )
        .join(" ");

      const holiday = holidays.find(
        (h) =>
          h.holiday_date.slice(0, 10) === date &&
          (h.company_id === null ||
            Number(h.company_id) === employee.company_id),
      );
      const dayOccurrences = absences.filter(
        (a) =>
          Number(a.employee_id) === employee.id &&
          dateInRange(date, a.start_date, a.end_date),
      );
      const absence = dayOccurrences.find(
        (item) => item.type !== "DECLARACAO",
      );
      const declarations = dayOccurrences.filter(
        (item) => item.type === "DECLARACAO",
      );
      const breakAdjustment = adjustWorkedMinutesForScheduledBreak(
        entries,
        scheduleDay || {},
        Boolean(employee.auto_deduct_scheduled_break) && !holiday && !absence && !scheduleDay?.is_day_off,
      );
      const workedMinutes = breakAdjustment.workedMinutes;

      let status = "NORMAL";
      let statusLabel: string | null = null;
      let expectedMinutes = Number(scheduleDay?.expected_minutes || 0);
      let normalMinutes = Math.min(workedMinutes, expectedMinutes);
      let overtimeMinutes = 0;
      let lateMinutes = 0;
      let absenceMinutes = 0;
      let excusedMinutes = 0;

      if (holiday) {
        status = "FERIADO";
        statusLabel = holiday.name;
        expectedMinutes = 0;
        normalMinutes = 0;
        overtimeMinutes = workedMinutes;
      } else if (absence) {
        status = absenceStatusMap[absence.type] || "ABONO";
        statusLabel = absence.reason || absence.type;
        excusedMinutes = fullDayExcusedMinutes(expectedMinutes, workedMinutes);
        normalMinutes = Math.min(workedMinutes, expectedMinutes);
        overtimeMinutes = Math.max(0, workedMinutes - expectedMinutes);
      } else if (scheduleDay?.is_day_off) {
        status = "FOLGA";
        statusLabel = "Folga";
        expectedMinutes = 0;
        normalMinutes = 0;
        overtimeMinutes = workedMinutes;
      } else {
        excusedMinutes = declarationCreditMinutes(
          scheduleDay || {},
          declarations,
          Math.max(0, expectedMinutes - workedMinutes),
        );
        if (expectedMinutes > 0 && entries.length === 0 && excusedMinutes === 0) {
          status = "FALTA";
          statusLabel = "Falta";
          absenceMinutes = expectedMinutes;
          normalMinutes = 0;
        } else {
          const lateTolerance = Number(schedule?.tolerance_late_minutes || 0);
          const overtimeTolerance = Number(
            schedule?.tolerance_overtime_minutes || 0,
          );
          const metrics = attendanceMetrics(
            expectedMinutes,
            workedMinutes,
            excusedMinutes,
            lateTolerance,
            overtimeTolerance,
          );
          lateMinutes = metrics.lateMinutes;
          overtimeMinutes = metrics.overtimeMinutes;
          normalMinutes = metrics.normalMinutes;
          if (excusedMinutes > 0) {
            status = "DECLARACAO";
            statusLabel =
              declarations
                .map((item) => item.reason)
                .filter(Boolean)
                .join("; ") || "Declaração";
          }
        }
      }

      const overtimeResult = applyOvertimeOverride(
        { overtimeMinutes, lateMinutes, absenceMinutes },
        overtimeOverrides.has(`${employee.id}:${date}`),
      );
      overtimeMinutes = overtimeResult.overtimeMinutes;
      const timeBankMinutes = overtimeResult.timeBankMinutes;

      await db.query(
        `INSERT INTO daily_time_calculations
         (tenant_id, company_id, employee_id, work_date, status, status_label, points_text,
          expected_minutes, worked_minutes, break_deducted_minutes, excused_minutes, normal_minutes, overtime_minutes, late_minutes,
          absence_minutes, night_minutes, time_bank_minutes, processed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ${BRASILIA_NOW_SQL})
         ON DUPLICATE KEY UPDATE
           company_id = VALUES(company_id), status = VALUES(status), status_label = VALUES(status_label),
           points_text = VALUES(points_text), expected_minutes = VALUES(expected_minutes),
            worked_minutes = VALUES(worked_minutes), break_deducted_minutes = VALUES(break_deducted_minutes), excused_minutes = VALUES(excused_minutes), normal_minutes = VALUES(normal_minutes),
           overtime_minutes = VALUES(overtime_minutes), late_minutes = VALUES(late_minutes),
           absence_minutes = VALUES(absence_minutes), time_bank_minutes = VALUES(time_bank_minutes),
           processed_at = VALUES(processed_at)`,
        [
          tenantId,
          employee.company_id,
          employee.id,
          date,
          status,
          statusLabel,
          pointsText || null,
          expectedMinutes,
          workedMinutes,
          breakAdjustment.deductedMinutes,
          excusedMinutes,
          normalMinutes,
          overtimeMinutes,
          lateMinutes,
          absenceMinutes,
          timeBankMinutes,
        ],
      );
      processed += 1;
    }
  }

  return { processed, employees: employeeRows.length, days: days.length };
}

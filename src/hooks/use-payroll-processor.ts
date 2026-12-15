"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { showError, showSuccess } from "@/utils/toast";

import { useCompanyDetails } from "./use-company-details";
import { useTaxTables } from "./use-tax-tables";
import { useWorkHoursSettings } from "./use-work-hours-settings";
import { usePublicHolidays } from "./use-public-holidays";
import { usePayCycleSettings } from "./use-pay-cycle-settings";
import { useUserTaxSettings } from "./use-user-tax-settings";
import { useEmployeesData } from "./use-employees-data";
import { usePayslipsData } from "./use-payslips-data";
import { useLoansData } from "./use-loans-data";
import { useSavingPlansData } from "./use-saving-plans-data";
import usePayrollSavingsEntries from "./use-payroll-savings-entries";
import { useLeaveData } from "./use-leave-data";
import { useTimesheetData } from "./use-timesheet-data";
import { useToDosData } from "./use-todos-data";
import { useCompensationComponents } from "./use-compensation-components";
import { useOvertimeRules } from "./use-overtime-rules";
import { usePayrollProcessingLogic } from "./use-payroll-processing-logic";

import {
  MockPayslip,
  Loan,
  SavingPlan,
  LeaveEntry,
  TimesheetEntry,
  ToDoEntry,
} from "@/lib/mock-data-interfaces";

// Re-export TaxTables interface from use-tax-tables
export type { TaxTables } from "./use-tax-tables";

export const usePayrollProcessorState = () => {
  const { isAuthenticated, isLoadingAuth, user } = useAuth();

  // Mock mode removed: always live-only
  const isMockDataEnabled = false;

  const [activeTaxYearForCalculations, setActiveTaxYearState] = useState<number>(new Date().getFullYear());

  const hasTriggeredGenerateToDosRef = useRef(false);
  const isGeneratingToDosRef = useRef(false);
  const refetchToDosFnRef = useRef<(() => void) | null>(null);

  // Quiet mode resyncs silently (used after payroll runs and when opening the
  // To-Dos page) so the list never shows stale items; manual Generate keeps the toast.
  const triggerGenerateToDos = useCallback(async (options?: { quiet?: boolean }) => {
    if (!isAuthenticated) return;
    // Only Admins may generate To-Dos (edge function enforces Admin)
    if (user?.role !== "Admin") return;

    try {
      const { error } = await supabase.functions.invoke("generate-todos");
      if (error) {
        if (!options?.quiet) {
          showError(`Failed to generate To-Dos: ${error.message}`);
        }
      } else {
        refetchToDosFnRef.current?.();
        if (!options?.quiet) {
          showSuccess("To-Dos refreshed successfully!");
        }
      }
    } catch (error: unknown) {
      if (!options?.quiet) {
        showError(`An unexpected error occurred while generating To-Dos: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    }
  }, [isAuthenticated, user?.role]);

  const safeTriggerGenerateToDos = useCallback(async () => {
    if (isGeneratingToDosRef.current) return;
    isGeneratingToDosRef.current = true;
    try {
      await triggerGenerateToDos();
      hasTriggeredGenerateToDosRef.current = true;
    } finally {
      isGeneratingToDosRef.current = false;
    }
  }, [triggerGenerateToDos]);

  const { companyDetails: supabaseCompanyDetails, isLoading: isLoadingCompanyDetails, refetchCompanyDetails, upsertCompanyDetails } =
    useCompanyDetails({ isMockDataEnabled, isAuthenticated, isLoadingAuth });

  const { taxTables, isLoadingTaxTables, refetchTaxTables, taxTableValidation, isTaxTablesReady } = useTaxTables({
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
    activeTaxYear: activeTaxYearForCalculations,
  });

  const { workHoursSettings, isLoadingWorkHoursSettings, saveWorkHoursSettings, refetchWorkHoursSettings } = useWorkHoursSettings({
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const { publicHolidays, isLoadingPublicHolidays, saveHoliday, deleteHoliday, importDefaultSouthAfricanHolidays } = usePublicHolidays({
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const { payCycleSettings, isLoadingPayCycleSettings, savePayCycleSettings, refetchPayCycleSettings } = usePayCycleSettings({
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const { userTaxSettings, isLoadingUserTaxSettings, saveUserTaxSettings, refetchUserTaxSettings } = useUserTaxSettings({
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const companyDetails = supabaseCompanyDetails;

  useEffect(() => {
    const liveYear = companyDetails?.activeTaxYear;
    if (typeof liveYear === "number" && liveYear > 0 && liveYear !== activeTaxYearForCalculations) {
      setActiveTaxYearState(liveYear);
    }
  }, [companyDetails, activeTaxYearForCalculations]);

  const setActiveTaxYearForCalculations = useCallback(
    (year: number) => {
      setActiveTaxYearState(year);
      upsertCompanyDetails({ activeTaxYear: year });
    },
    [upsertCompanyDetails]
  );

  const companyNameForEmployeeId = useMemo(() => {
    return companyDetails?.companyLegalName || companyDetails?.companyTradingName || "Company";
  }, [companyDetails]);

  // Live collections. (initial* are ignored when not in mock mode)
  const { employees, isLoadingEmployees, isMutatingEmployee, addOrUpdateEmployee: baseAddOrUpdateEmployee, deleteEmployee: baseDeleteEmployee, refetchEmployees } =
    useEmployeesData({ isMockDataEnabled, companyName: companyNameForEmployeeId, isAuthenticated, isLoadingAuth });

  const emptyPayslips = useMemo<MockPayslip[]>(() => [], []);
  const emptyLoans = useMemo<Loan[]>(() => [], []);
  const emptySavingPlans = useMemo<SavingPlan[]>(() => [], []);
  const emptyLeaveRecords = useMemo<LeaveEntry[]>(() => [], []);
  const emptyTimesheets = useMemo<TimesheetEntry[]>(() => [], []);
  const emptyToDos = useMemo<ToDoEntry[]>(() => [], []);

  const { payslips, setPayslips, isLoadingPayslips, upsertPayslip, batchUpsertPayslips, refetchPayslips } = usePayslipsData({
    initialPayslips: emptyPayslips,
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const { earningComponents, deductionComponents, assignments, isLoading: isLoadingComponents, refetch: refetchComponents } = useCompensationComponents();
  const { rules: overtimeRules, isLoading: isLoadingOvertimeRules, refetch: refetchOvertimeRules } = useOvertimeRules();

  const { loans, isLoadingLoans, addLoan, updateLoan, deleteLoan, togglePauseDeduction, applyManualPayment } = useLoansData({
    initialLoans: emptyLoans,
    employees,
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const { savingPlans, isLoadingSavingPlans, addSavingPlan, updateSavingPlan } = useSavingPlansData({
    initialSavingPlans: emptySavingPlans,
    employees,
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const { payrollSavingsEntries, isLoadingPayrollSavingsEntries, recordSavingsPayment, refetchPayrollSavingsEntries } = usePayrollSavingsEntries({
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const {
    leaveRecords,
    isLoadingLeaveRecords,
    addLeaveRecord,
    updateLeaveRecord,
    deleteLeaveRecord,
    approveLeaveRecord,
    rejectLeaveRecord,
    cancelLeaveRequest,
    refetchLeaveRecords,
  } = useLeaveData({
    initialLeaveRecords: emptyLeaveRecords,
    employees,
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
  });

  const {
    timesheets,
    isLoadingTimesheets,
    timesheetsLoaded,
    refetchTimesheets,
    addOrUpdateTimesheet,
    deleteTimesheet,
    updateTimesheetStatus,
    addTimesheetBatch,
    isEditing: isEditingTimesheet,
    editingTimesheet,
    getEmployeeName,
    startEditing: startEditingTimesheet,
    cancelEditing: cancelEditingTimesheet,
    isLeaveDay,
    getLeaveTypeForDay,
  } = useTimesheetData({
    initialTimesheets: emptyTimesheets,
    employees,
    leaveRecords,
    isMockDataEnabled,
    isAuthenticated,
    isLoadingAuth,
    workHoursSettings,
  });

  const { toDos, pendingCount, isLoadingToDos, markToDoAsDone, refetchToDos } = useToDosData({
    initialToDos: emptyToDos,
    isMockDataEnabled,
    employees,
    addOrUpdateEmployee: baseAddOrUpdateEmployee,
    isAuthenticated,
    isLoadingAuth,
  });

  refetchToDosFnRef.current = refetchToDos;

  const { runPayrollProcess, calculateSinglePayslipPreview } = usePayrollProcessingLogic(
    employees,
    payslips,
    loans,
    savingPlans,
    leaveRecords,
    timesheets,
    taxTables,
    taxTableValidation,
    isLoadingTaxTables,
    userTaxSettings,
    payrollSavingsEntries,
    workHoursSettings || null,
    publicHolidays || [],
    companyDetails || null,
    setPayslips,
    updateLoan,
    updateSavingPlan,
    updateTimesheetStatus,
    batchUpsertPayslips,
    recordSavingsPayment,
    isMockDataEnabled,
    earningComponents,
    deductionComponents,
    assignments,
    overtimeRules || undefined,
    // After a run, resync to-dos so cleared tasks disappear without reopening the app.
    () => triggerGenerateToDos({ quiet: true })
  );

  // Initial To-Do generation when live + authenticated
  useEffect(() => {
    if (!isAuthenticated || isLoadingAuth) return;

    if (!hasTriggeredGenerateToDosRef.current) {
      safeTriggerGenerateToDos();
    }
  }, [isAuthenticated, isLoadingAuth, safeTriggerGenerateToDos]);

  // Central soft-refresh when app regains focus/visibility
  useEffect(() => {
    const lastRefetchTsRef = { current: 0 } as { current: number };
    const MIN_INTERVAL = 10000; // 10s throttle

    const handler = async () => {
      const now = Date.now();
      if (now - lastRefetchTsRef.current < MIN_INTERVAL) return;
      lastRefetchTsRef.current = now;

      if (!isAuthenticated || isLoadingAuth) return;

      const w = window as Window & { __appRefreshInProgress?: boolean };
      if (w.__appRefreshInProgress) return;
      w.__appRefreshInProgress = true;

      try {
        // Run sequentially to avoid saturating the browser / Supabase connection pool
        // when users return to the tab (especially after opening PDFs).
        const tasks: Array<() => unknown> = [
          () => refetchCompanyDetails?.(),
          () => refetchTaxTables?.(activeTaxYearForCalculations),
          () => refetchWorkHoursSettings?.(),
          () => refetchPayCycleSettings?.(),
          () => refetchUserTaxSettings?.(),
          () => refetchPayslips?.(),
          () => refetchPayrollSavingsEntries?.(),
          () => refetchLeaveRecords?.(),
          () => refetchTimesheets?.(),
          () => refetchToDosFnRef.current?.(),
          () => refetchComponents?.(),
          () => refetchOvertimeRules?.(),
          () => (typeof refetchEmployees === "function" ? refetchEmployees() : undefined),
        ];

        for (const t of tasks) {
          try {
            await Promise.resolve(t());
          } catch {
            // ignore individual refresh failures; next refresh cycle will recover
          }
        }
      } finally {
        w.__appRefreshInProgress = false;
      }
    };

    window.addEventListener("appFocusRefresh", handler);
    return () => {
      window.removeEventListener("appFocusRefresh", handler);
    };
  }, [
    isAuthenticated,
    isLoadingAuth,
    refetchCompanyDetails,
    refetchTaxTables,
    refetchWorkHoursSettings,
    refetchPayCycleSettings,
    refetchUserTaxSettings,
    refetchPayslips,
    refetchPayrollSavingsEntries,
    refetchLeaveRecords,
    refetchTimesheets,
    refetchEmployees,
    refetchComponents,
    refetchOvertimeRules,
    activeTaxYearForCalculations,
  ]);

  return {
    employees,
    addOrUpdateEmployee: baseAddOrUpdateEmployee,
    deleteEmployee: baseDeleteEmployee,
    payslips,
    loans,
    savingPlans,
    leaveRecords,
    timesheets,
    isEditingTimesheet,
    editingTimesheet,
    getEmployeeName,
    startEditingTimesheet,
    cancelEditingTimesheet,
    isLeaveDay,
    getLeaveTypeForDay,
    timesheetsLoaded,
    refetchTimesheets,
    toDos,
    pendingCount,
    companyDetails,
    isLoadingCompanyDetails,
    isMockDataEnabled,
    taxTables,
    taxTableValidation,
    isTaxTablesReady,
    isLoadingTaxTables,
    refetchTaxTables,
    workHoursSettings,
    isLoadingWorkHoursSettings,
    isLoadingPublicHolidays,
    payCycleSettings,
    isLoadingPayCycleSettings,
    userTaxSettings,
    isLoadingUserTaxSettings,
    isLoadingEmployees,
    isMutatingEmployee,
    isLoadingLoans,
    isLoadingSavingPlans,
    isLoadingLeaveRecords,
    isLoadingTimesheets,
    isLoadingToDos,
    isLoadingPayslips,
    payrollSavingsEntries,
    isLoadingPayrollSavingsEntries,
    isLoadingComponents,
    isLoadingOvertimeRules,
    runPayrollProcess,
    calculateSinglePayslipPreview,
    triggerGenerateToDos,
    addLoan,
    updateLoan,
    deleteLoan,
    togglePauseDeduction,
    applyManualPayment,
    addSavingPlan,
    updateSavingPlan,
    addLeaveRecord,
    updateLeaveRecord,
    deleteLeaveRecord,
    approveLeaveRecord,
    rejectLeaveRecord,
    cancelLeaveRequest,
    refetchLeaveRecords,
    addOrUpdateTimesheet,
    deleteTimesheet,
    updateTimesheetStatus,
    addTimesheetBatch,
    markToDoAsDone,
    isAuthenticated,
    isLoadingAuth,
    refetchEmployees,
    refetchPayslips,
    refetchPayrollSavingsEntries,
    activeTaxYearForCalculations,
    setActiveTaxYearForCalculations,
    publicHolidays,
    saveHoliday,
    deleteHoliday,
    importDefaultSouthAfricanHolidays,
  };
};
"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Users } from "lucide-react";
import {
  CROWDING_LEVELS,
  crowdingLabel,
  getCrowding,
  reportCrowding,
  type CrowdingLevel,
} from "@/lib/transport/crowding";
import { transportQueryKeys } from "@/lib/transport/query-keys";
import { rideErrorMessage } from "@/lib/transport/rides-api";
import { cn } from "@/lib/utils";
import TurnstileWidget, { TURNSTILE_ENABLED } from "../TurnstileWidget";
import { RIDE_SECONDARY_BUTTON } from "./RideStatusPill";

/** For whoever is on the bus: shows how full it is and lets them say so. */
export default function CrowdingReport({ vehicleId, now }: { vehicleId: string; now: number }) {
  const queryClient = useQueryClient();
  const queryKey = transportQueryKeys.bus.crowding(vehicleId);
  const { data } = useQuery({
    queryKey,
    queryFn: ({ signal }) => getCrowding(vehicleId, signal),
    staleTime: 2 * 60_000,
    retry: false,
  });
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const report = useMutation({
    mutationFn: (level: CrowdingLevel) => reportCrowding(vehicleId, level, token),
    onSuccess: (crowding) => {
      queryClient.setQueryData(queryKey, crowding);
      setOpen(false);
    },
    onSettled: () => {
      setToken("");
      setResetKey((key) => key + 1);
    },
  });
  const waiting = TURNSTILE_ENABLED && !token;

  return (
    <div className="mt-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(RIDE_SECONDARY_BUTTON, "w-full justify-between text-xs")}
      >
        <span className="inline-flex items-center gap-2">
          <Users className="h-4 w-4 shrink-0" aria-hidden />
          Informar lotação
        </span>
        <span role="status" className="text-[11px] font-medium text-foreground/75">
          {crowdingLabel(data, now)}
        </span>
      </button>
      {open && (
        <>
          <div role="group" aria-label="Como está o ônibus agora?" className="mt-1.5 flex gap-1.5">
            {(Object.keys(CROWDING_LEVELS) as CrowdingLevel[]).map((level) => (
              <button
                key={level}
                type="button"
                disabled={waiting || report.isPending}
                onClick={() => report.mutate(level)}
                className={cn(RIDE_SECONDARY_BUTTON, "flex-1 text-xs")}
              >
                {CROWDING_LEVELS[level]}
              </button>
            ))}
          </div>
          <TurnstileWidget action="crowding" onToken={setToken} resetKey={resetKey} onError={setSecurityError} />
          {waiting && !securityError && <p className="mt-2 text-xs text-foreground/75">Verificando segurança…</p>}
          {report.error && (
            <p role="alert" className="mt-2 text-xs font-medium text-destructive">
              {rideErrorMessage(report.error, "Não foi possível enviar a lotação agora.")}
            </p>
          )}
        </>
      )}
    </div>
  );
}

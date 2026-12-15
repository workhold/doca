import { useEffect, useState } from "react";
import { api } from "@web/shared/api.js";
import type { PublicMode, PublicResourceKind } from "@core/modules/deployment/policies.js";

type DiscoveryPolicy = {
  publicDiscovery: boolean;
  publicModes: Record<PublicResourceKind, PublicMode>;
};

export function useDiscoveryPolicy(enabled = true) {
  const [policy, setPolicy] = useState<DiscoveryPolicy | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void api<DiscoveryPolicy>("/discovery/policy", "GET", undefined, controller.signal)
        .then((policy) => {
          if (!controller.signal.aborted) setPolicy(policy);
        })
        .catch(() => {
          if (!controller.signal.aborted) setPolicy(null);
        });
    };
    load();
    window.addEventListener("focus", load);
    window.addEventListener("doca-discovery-policy", load);
    return () => {
      request?.abort();
      window.removeEventListener("focus", load);
      window.removeEventListener("doca-discovery-policy", load);
    };
  }, [enabled]);

  return enabled ? policy : null;
}

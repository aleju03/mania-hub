import { createFileRoute } from "@tanstack/react-router";

import { forwardNativeRequest } from "#/lib/companella-integration/proxy-server";

// Etterna's replay file for the play, the gzip bytes as Etterna saved them,
// when the manifest named it as etterna.replay_v2_file.
export const Route = createFileRoute("/api/integrations/companella/v1/submissions/$id/replay-v2")({
  server: {
    handlers: {
      PUT: async ({ request, params }) => forwardNativeRequest(request, "submissionReplayV2", { id: params.id }),
    },
  },
});

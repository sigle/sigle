"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Routes } from "@/lib/routes";
import { sigleApiClient } from "@/lib/sigle";

/**
 * Opens a published post in the editor by creating (or resuming) its working
 * draft on the server, then navigating to `/p/{postId}/edit`.
 */
export const useEditPost = () => {
  const router = useRouter();
  const queryClient = useQueryClient();

  const { mutateAsync, isPending } = sigleApiClient.useMutation(
    "post",
    "/api/me/posts/{postId}/edit",
    {
      onError: (error: { message: string }) => {
        toast.error("Failed to open editor", {
          description: error.message,
        });
      },
    },
  );

  const editPost = async (postId: string): Promise<void> => {
    try {
      const draft = await mutateAsync({
        params: { path: { postId } },
      });

      void queryClient.invalidateQueries({ queryKey: ["get", "/api/drafts"] });
      void queryClient.invalidateQueries({
        queryKey: ["get", "/api/me/posts"],
      });

      router.push(Routes.editPost({ postId: draft.id }));
    } catch {
      // Handled by the mutation `onError` toast.
    }
  };

  return { editPost, isPending };
};

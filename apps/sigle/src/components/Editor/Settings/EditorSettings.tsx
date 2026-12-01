import { IconChevronRight } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Routes } from "@/lib/routes";
import { sigleApiClient } from "@/lib/sigle";
import type { EditorPostFormData } from "../EditorFormProvider";
import { useEditorStore } from "../store";
import { GeneralSettings } from "./GeneralSettings";
import { MetaSettings } from "./MetaSettings";

interface EditorSettingsProps {
  postId: string;
  postHidden?: boolean;
}

export const EditorSettings = ({
  postId,
  postHidden = false,
}: EditorSettingsProps) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { watch } = useFormContext<EditorPostFormData>();
  const type = watch("type");
  const menuOpen = useEditorStore((state) => state.menuOpen);
  const setMenuOpen = useEditorStore((state) => state.setMenuOpen);
  const setDiscardingDraftId = useEditorStore(
    (state) => state.setDiscardingDraftId,
  );
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);

  const { mutateAsync: deleteDraft, isPending: isDeleting } =
    sigleApiClient.useMutation("delete", "/api/drafts/{draftId}", {
      onError: (error: { message: string }) => {
        toast.error("Failed to discard changes", {
          description: error.message,
        });
      },
    });

  const onDiscard = async () => {
    setDiscardingDraftId(postId);

    try {
      await deleteDraft({
        params: {
          path: {
            draftId: postId,
          },
        },
      });
    } catch {
      setDiscardingDraftId(null);
      return;
    }

    queryClient.removeQueries({
      queryKey: sigleApiClient.queryOptions("get", "/api/drafts/{draftId}", {
        params: { path: { draftId: postId } },
      }).queryKey,
    });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["get", "/api/drafts"] }),
      queryClient.invalidateQueries({ queryKey: ["get", "/api/me/posts"] }),
    ]);

    setDiscardDialogOpen(false);
    setMenuOpen(false);
    toast.message("Changes discarded");
    router.push(postHidden ? "/dashboard/published" : Routes.post({ postId }));
  };

  return (
    <>
      <Drawer
        open={!!menuOpen}
        onOpenChange={setMenuOpen}
        swipeDirection="right"
      >
        <DrawerContent>
          {menuOpen === true ? (
            <div className="animate-in slide-in-from-right-5 fade-in">
              <DrawerHeader className="pt-6 pb-4">
                <DrawerTitle className="headline text-2xl">
                  Post settings
                </DrawerTitle>
              </DrawerHeader>

              <div className="mx-4 border-t border-border">
                <GeneralSettings />

                <button
                  type="button"
                  className="group flex w-full items-center justify-between gap-4 border-b border-border py-4 text-left"
                  onClick={() => setMenuOpen("meta")}
                >
                  <span>
                    <span className="block text-sm font-medium">
                      Search and social preview
                    </span>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      Title, description and canonical link.
                    </span>
                  </span>
                  <IconChevronRight
                    size={16}
                    className="shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                  />
                </button>

                {type === "published" ? (
                  <div className="py-4">
                    <p className="text-sm font-medium">Unpublished changes</p>
                    <p className="mt-1 mb-3 text-sm text-muted-foreground">
                      Remove this working draft and keep your published story as
                      is.
                    </p>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() => setDiscardDialogOpen(true)}
                    >
                      Discard changes
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {menuOpen === "meta" ? <MetaSettings /> : null}
        </DrawerContent>
      </Drawer>

      {type === "published" ? (
        <Dialog
          open={discardDialogOpen}
          onOpenChange={(open) => {
            if (!isDeleting) {
              setDiscardDialogOpen(open);
            }
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="headline text-2xl/tight">
                Discard unpublished changes?
              </DialogTitle>
              <DialogDescription>
                Your unsaved edits will be deleted. The published version of
                this story will stay untouched.
              </DialogDescription>
            </DialogHeader>

            <DialogFooter>
              <DialogClose
                render={
                  <Button
                    type="button"
                    variant="outline"
                    autoFocus
                    disabled={isDeleting}
                  >
                    Cancel
                  </Button>
                }
              />
              <Button
                type="button"
                variant="destructive"
                loading={isDeleting}
                onClick={onDiscard}
              >
                Discard changes
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
};

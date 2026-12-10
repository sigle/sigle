import "./editor-tiptap.css";
import TipTapBlockquote from "@tiptap/extension-blockquote";
import TipTapBold from "@tiptap/extension-bold";
import TipTapBulletList from "@tiptap/extension-bullet-list";
import TipTapCode from "@tiptap/extension-code";
import TipTapCodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import TipTapDocument from "@tiptap/extension-document";
import TipTapHardBreak from "@tiptap/extension-hard-break";
import TipTapHeading from "@tiptap/extension-heading";
import TipTapHorizontalRule from "@tiptap/extension-horizontal-rule";
import TipTapItalic from "@tiptap/extension-italic";
import TipTapLink from "@tiptap/extension-link";
import TipTapListItem from "@tiptap/extension-list-item";
import TipTapOrderedList from "@tiptap/extension-ordered-list";
import TipTapParagraph from "@tiptap/extension-paragraph";
import TipTapStrike from "@tiptap/extension-strike";
import TipTapText from "@tiptap/extension-text";
import TipTapTypography from "@tiptap/extension-typography";
import {
  CharacterCount as TipTapCharacterCount,
  Dropcursor as TipTapDropcursor,
  UndoRedo as TipTapUndoRedo,
} from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { useParams } from "next/navigation";
import { usePostHog } from "posthog-js/react";
import { useEffect, useState } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { UpgradeDialog } from "@/components/Shared/UpgradeDialog";
import { Button } from "@/components/ui/button";
import { useWindowSize } from "@/hooks/useWindowSize";
import { sigleApiClient } from "@/lib/sigle";
import { getErrorMessage } from "@/lib/utils";
import type { EditorPostFormData } from "./EditorFormProvider";
import { EditorBottomInfo } from "./BottomInfo";
import { EditorBubbleMenu } from "./BubbleMenu";
import { CodeBlockComponent, lowlight } from "./extensions/CodeBlock";
import { TipTapImage } from "./extensions/Image";
import { TipTapMobileScroll } from "./extensions/MobileScroll";
import { TipTapPlaceholder } from "./extensions/Placeholder";
import { slashCommands } from "./extensions/SlashCommand/commands";
import { SlashCommands } from "./extensions/SlashCommand/SlashCommands";
import { TipTapEmbed } from "./extensions/Twitter";
import { EditorFloatingMenu } from "./FloatingMenu";
import { useEditorStore } from "./store";

interface EditorTipTapProps {
  /** Whether the user can upload images, which is only on the Pro plan. */
  canUploadImages?: boolean;
}

export const EditorTipTap = ({
  canUploadImages = false,
}: EditorTipTapProps) => {
  const postId = useParams<{ postId: string }>().postId;
  const posthog = usePostHog();
  const { width } = useWindowSize();
  const isMobile = width ? width < 768 : false;
  const { setValue, getValues } = useFormContext<EditorPostFormData>();
  const setEditor = useEditorStore((state) => state.setEditor);

  // What offered a free user to upgrade for image uploads, null when closed.
  const [imageUpgradeTrigger, setImageUpgradeTrigger] = useState<
    "slash_image" | "image_drop" | null
  >(null);

  const { mutateAsync: uploadImage } = sigleApiClient.useMutation(
    "post",
    "/api/drafts/{draftId}/images",
  );

  const editor = useEditor({
    immediatelyRender: true,
    // Tiptap makes the editor a textbox, and its placeholders are not a name:
    // assistive technologies announce it as "Content", next to the "Title".
    editorProps: { attributes: { "aria-label": "Content" } },
    extensions: [
      TipTapCharacterCount,
      // Nodes
      TipTapDocument,
      TipTapParagraph,
      TipTapText,
      TipTapBlockquote.extend({ content: "paragraph+" }),
      TipTapLink.configure({
        openOnClick: false,
        // We disable the link on paste because we have other plugins listening to links like twitter or youtube...
        linkOnPaste: false,
      }),
      TipTapListItem,
      TipTapBulletList,
      TipTapOrderedList,
      TipTapHardBreak,
      TipTapHeading.configure({
        // Only allow h2 and h3
        levels: [2, 3],
      }),
      TipTapHorizontalRule,
      TipTapCodeBlockLowlight.extend({
        addNodeView() {
          return ReactNodeViewRenderer(CodeBlockComponent);
        },
      }).configure({
        lowlight,
      }),
      TipTapImage.configure({
        onUploadUnavailable: () => setImageUpgradeTrigger("image_drop"),
        uploadFile: !canUploadImages
          ? undefined
          : async (file: File) => {
              posthog.capture("editor_image_upload_start", {
                postId,
              });

              try {
                // SAFETY: the endpoint reads a raw binary body, but openapi-typescript
                // models `format: binary` request bodies as strings. The file is
                // passed through `bodySerializer` unchanged.
                const data = await uploadImage({
                  params: {
                    path: {
                      draftId: postId,
                    },
                  },
                  headers: {
                    "Content-Type": file.type,
                  },
                  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
                  body: file as never,
                  bodySerializer: () => file,
                });

                posthog.capture("editor_image_upload_success", {
                  postId,
                });

                return data.url;
              } catch (error) {
                toast.error("Failed to upload image", {
                  description: getErrorMessage(error),
                });
                posthog.capture("editor_image_upload_error", {
                  postId,
                  error: getErrorMessage(error),
                });
                throw error;
              }
            },
      }),
      // Marks
      TipTapBold,
      TipTapCode,
      TipTapItalic,
      TipTapStrike,
      // Extensions
      Markdown,
      TipTapDropcursor.configure({
        class: "bg-primary",
        width: 2,
      }),
      TipTapUndoRedo,
      TipTapPlaceholder(isMobile),
      TipTapTypography,
      // Custom extensions
      TipTapEmbed,
      !isMobile
        ? SlashCommands.configure({
            // Free users see the Pro commands, which offer them Pro.
            commands: canUploadImages
              ? slashCommands
              : slashCommands.map((command) =>
                  command.proOnly
                    ? {
                        ...command,
                        locked: true,
                        command: ({ editor, range }) => {
                          if (range) {
                            editor.chain().focus().deleteRange(range).run();
                          }

                          setImageUpgradeTrigger("slash_image");
                        },
                      }
                    : command,
                ),
          })
        : undefined,
      isMobile ? TipTapMobileScroll : undefined,
    ].filter((extension) => extension !== undefined),
    content: getValues().content || "<p></p>",
    contentType: getValues().content ? "markdown" : "html",
    onCreate: ({ editor }) => {
      const contentMarkdown = editor.getMarkdown();

      if (getValues("content") !== contentMarkdown) {
        setValue("content", contentMarkdown);
      }
    },
    onUpdate: ({ editor }) => {
      const contentMarkdown = editor.getMarkdown();
      setValue("content", contentMarkdown);
    },
  });

  // Share the editor this component renders. Not from `onCreate`: in React
  // strict mode, the editor of the discarded first render is created too, and
  // destroyed right after, which would leave the store a destroyed editor.
  useEffect(() => {
    setEditor(editor);
  }, [editor, setEditor]);

  return (
    <div className="prose pb-5 lg:prose-lg dark:prose-invert prose-h1:headline prose-h2:headline prose-h3:headline prose-h4:headline">
      {/* oxlint-disable-next-line better-tailwindcss/no-unknown-classes */}
      <EditorContent className="editor" editor={editor} />
      {editor && !isMobile && <EditorBubbleMenu editor={editor} />}
      {editor && !isMobile && <EditorFloatingMenu editor={editor} />}
      {editor && !isMobile && <EditorBottomInfo editor={editor} />}
      <UpgradeDialog
        open={imageUpgradeTrigger !== null}
        onOpenChange={(open) => {
          if (!open) {
            setImageUpgradeTrigger(null);
          }
        }}
        trigger={imageUpgradeTrigger ?? "slash_image"}
        title="Upload images with Pro"
        description="Image uploads are part of Pro, unlocked by holding an Explorer Guild NFT. You can still embed an image from a link."
      >
        <Button
          variant="outline"
          onClick={() => {
            setImageUpgradeTrigger(null);
            editor?.chain().focus().insertImageUrlInput().run();
          }}
        >
          Embed from URL
        </Button>
      </UpgradeDialog>
    </div>
  );
};

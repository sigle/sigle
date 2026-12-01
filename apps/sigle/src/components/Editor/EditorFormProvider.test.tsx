import { render, screen } from "@testing-library/react";
import { useFormContext } from "react-hook-form";
import { describe, expect, it } from "vite-plus/test";
import type { EditorPostFormData } from "./EditorFormProvider";
import { EditorFormProvider } from "./EditorFormProvider";
import { useEditorStore } from "./store";

const FormTypeReader = () => {
  const { watch } = useFormContext<EditorPostFormData>();
  return <span data-testid="form-type">{watch("type")}</span>;
};

const defaultPost = {
  id: "test-id",
  postId: null,
  postHidden: false,
  title: "",
  content: "",
  metaTitle: null,
  metaDescription: null,
  coverImage: null,
  tags: [],
  canonicalUri: null,
  contentWarning: null,
  publishStatus: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe(EditorFormProvider, () => {
  it("resets the editor state when the draft is left", () => {
    const { unmount } = render(
      <EditorFormProvider post={defaultPost}>
        <div />
      </EditorFormProvider>,
    );

    useEditorStore.setState({ publishOpen: true, menuOpen: "meta" });

    unmount();

    expect(useEditorStore.getState()).toMatchObject({
      publishOpen: false,
      menuOpen: false,
    });
  });

  it("resets the editor state when switching to another draft", () => {
    const { rerender } = render(
      <EditorFormProvider post={defaultPost}>
        <div />
      </EditorFormProvider>,
    );

    useEditorStore.setState({ publishOpen: true });

    rerender(
      <EditorFormProvider post={{ ...defaultPost, id: "other-id" }}>
        <div />
      </EditorFormProvider>,
    );

    expect(useEditorStore.getState().publishOpen).toBe(false);
  });

  it("sets type to draft for unpublished drafts and published for edit drafts", () => {
    const { unmount } = render(
      <EditorFormProvider post={defaultPost}>
        <FormTypeReader />
      </EditorFormProvider>,
    );

    expect(screen.getByTestId("form-type")).toHaveTextContent("draft");
    unmount();

    render(
      <EditorFormProvider post={{ ...defaultPost, postId: defaultPost.id }}>
        <FormTypeReader />
      </EditorFormProvider>,
    );

    expect(screen.getByTestId("form-type")).toHaveTextContent("published");
  });
});

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "@/lib/api.ts";

import { operatorPath, profileKey } from "./useShopOperator.ts";

function readFile(image: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(new Error());
    reader.onerror = () => reject(new Error());
    reader.readAsDataURL(image);
  });
}

export function useShopLogo(id: number | undefined) {
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const preview = useMutation({
    mutationFn: async (value: string | File) => {
      if (!id) throw new Error();
      if (typeof value !== "string" && value.size > 5 * 1024 * 1024) throw new Error();
      const source = typeof value === "string" ? value : await readFile(value);
      const { logo, signature } = await api.post<{ logo: string; signature: string }>(
        operatorPath(id) + "/logo/preview",
        { source },
      );
      // Never use a lossy preview as a fresh upload.
      return typeof value === "string"
        ? { logo, source: logo, signature }
        : { logo, source, signature: undefined };
    },
  });
  const save = useMutation({
    mutationFn: async (source: string | null) => {
      if (!id) throw new Error();
      const signature =
        source !== null && source === preview.data?.source ? preview.data.signature : undefined;
      return api.put(operatorPath(id) + "/logo", signature ? { source, signature } : { source });
    },
    onSuccess: async () => {
      if (!id) return;
      await Promise.all(
        [profileKey(id), ["shops-admin"], ["shop", id]].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
      setUrl("");
      preview.reset();
    },
  });
  function change(value: string) {
    setUrl(value);
    preview.reset();
    save.reset();
  }
  function upload(input: HTMLInputElement) {
    const image = input.files?.[0];
    input.value = "";
    if (!image) return;
    change("");
    preview.mutate(image);
  }
  const source = preview.data?.source || url.trim();
  return { url, change, upload, source, preview, save, busy: preview.isPending || save.isPending };
}

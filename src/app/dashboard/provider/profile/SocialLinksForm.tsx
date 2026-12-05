"use client";

import { useState, useTransition } from "react";
import { updateSocialLinks } from "./actions";
import { ProfileSave } from "./ProfileSave";
import { SOCIAL_PLATFORMS, type SocialLinks } from "@/types/provider-profile";
import styles from "./profile.module.css";

function extractHandle(url: string, prefix: string) {
  const value = url
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "");
  return value.toLowerCase().startsWith(prefix.toLowerCase())
    ? value.slice(prefix.length)
    : value;
}

export function SocialLinksForm({ initialData }: { initialData: SocialLinks }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [handles, setHandles] = useState(() =>
    Object.fromEntries(
      SOCIAL_PLATFORMS.map(({ key, prefix, fullUrl }) => [
        key,
        fullUrl
          ? (initialData[key] ?? "")
          : extractHandle(initialData[key] ?? "", prefix),
      ]),
    ),
  );

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    const links: SocialLinks = {};
    for (const platform of SOCIAL_PLATFORMS) {
      const value = handles[platform.key].trim();
      if (!value) continue;
      if (platform.fullUrl) {
        links[platform.key] = /^[\w+.-]+:\/\//.test(value)
          ? value
          : `https://${value}`;
      } else {
        const handle = extractHandle(value, platform.prefix).replace(
          /^[@/]+/,
          "",
        );
        links[platform.key] = `https://${platform.prefix}${handle}`;
      }
    }
    startTransition(async () => {
      try {
        const result = await updateSocialLinks(links);
        if (result.success) setNotice("Online links saved.");
        else
          setError(result.error || "We couldn’t save your links. Try again.");
      } catch {
        setError("We couldn’t save your links. Try again.");
      }
    });
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <p className={styles.hint}>
        Add a website or social account where clients can see your work.
      </p>
      <fieldset
        className={`${styles.fields} ${styles.linkFields}`}
        disabled={pending}
      >
        {SOCIAL_PLATFORMS.map(
          ({ key, label, placeholder, prefix, fullUrl }) => (
            <div className={styles.field} key={key}>
              <label htmlFor={`profile-link-${key}`}>{label}</label>
              <div className={styles.linkInput}>
                {!fullUrl && <span id={`profile-prefix-${key}`}>{prefix}</span>}
                <input
                  id={`profile-link-${key}`}
                  value={handles[key]}
                  placeholder={placeholder}
                  inputMode="url"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-describedby={
                    fullUrl ? undefined : `profile-prefix-${key}`
                  }
                  onChange={(event) => {
                    setNotice("");
                    setHandles((previous) => ({
                      ...previous,
                      [key]: event.target.value,
                    }));
                  }}
                />
              </div>
            </div>
          ),
        )}
      </fieldset>
      <ProfileSave pending={pending} error={error} notice={notice} />
    </form>
  );
}

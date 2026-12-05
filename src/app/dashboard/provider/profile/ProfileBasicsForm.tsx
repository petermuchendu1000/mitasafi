"use client";

import { useState, useTransition } from "react";
import { Check } from "lucide-react";
import { updateProfileBasics } from "./actions";
import { ProfileSave } from "./ProfileSave";
import {
  LANGUAGE_OPTIONS,
  YEARS_EXPERIENCE_OPTIONS,
} from "@/types/provider-profile";
import styles from "./profile.module.css";

export function ProfileBasicsForm({
  initialData,
}: {
  initialData: {
    headline: string;
    bio: string;
    years_experience: string;
    languages: string[];
  };
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [headline, setHeadline] = useState(initialData.headline);
  const [bio, setBio] = useState(initialData.bio);
  const [experience, setExperience] = useState(initialData.years_experience);
  const [languages, setLanguages] = useState(initialData.languages);
  const languageChoices = [
    ...new Set([...LANGUAGE_OPTIONS, ...initialData.languages]),
  ];

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!languages.length) {
      setError("Choose at least one language.");
      return;
    }
    startTransition(async () => {
      try {
        const result = await updateProfileBasics({
          headline: headline.trim(),
          bio: bio.trim(),
          years_experience: experience,
          languages,
        });
        if (result.success) setNotice("Profile details saved.");
        else
          setError(result.error || "We couldn’t save your changes. Try again.");
      } catch {
        setError("We couldn’t save your changes. Try again.");
      }
    });
  }

  return (
    <form
      className={styles.form}
      onSubmit={submit}
      onChange={() => setNotice("")}
    >
      <fieldset className={styles.fields} disabled={pending}>
        <div className={styles.field}>
          <label htmlFor="profile-headline">Headline</label>
          <input
            id="profile-headline"
            value={headline}
            onChange={(event) => setHeadline(event.target.value)}
            minLength={10}
            maxLength={80}
            required
            aria-describedby="profile-headline-hint"
            placeholder="e.g. Home cleaner in Juja and Ruiru"
          />
          <p id="profile-headline-hint" className={styles.hint}>
            10–80 characters
          </p>
        </div>

        <div className={styles.field}>
          <label htmlFor="profile-bio">Bio</label>
          <textarea
            id="profile-bio"
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            minLength={100}
            maxLength={500}
            rows={5}
            required
            aria-describedby="profile-bio-hint"
            placeholder="Tell clients what you do and what they can expect when they book you."
          />
          <p id="profile-bio-hint" className={styles.hint}>
            100–500 characters <span>{bio.length}/500</span>
          </p>
        </div>

        <div className={styles.field}>
          <label htmlFor="profile-experience">Years of experience</label>
          <select
            id="profile-experience"
            required
            value={experience}
            onChange={(event) => setExperience(event.target.value)}
          >
            <option value="">Select your experience</option>
            {experience &&
              !YEARS_EXPERIENCE_OPTIONS.some(
                (option) => option.value === experience,
              ) && <option value={experience}>{experience}</option>}
            {YEARS_EXPERIENCE_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div role="group" aria-labelledby="profile-language-label">
          <p className={styles.label} id="profile-language-label">
            Languages you speak
          </p>
          <div className={styles.chips}>
            {languageChoices.map((language) => (
              <button
                key={language}
                type="button"
                aria-pressed={languages.includes(language)}
                onClick={() => {
                  setNotice("");
                  setLanguages((previous) =>
                    previous.includes(language)
                      ? previous.filter((item) => item !== language)
                      : [...previous, language],
                  );
                }}
              >
                {languages.includes(language) && (
                  <Check size={15} aria-hidden="true" />
                )}
                {language}
              </button>
            ))}
          </div>
        </div>
      </fieldset>
      <ProfileSave pending={pending} error={error} notice={notice} />
    </form>
  );
}

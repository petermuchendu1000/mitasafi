# MitaSafi social publishing

Open **Social posts** in the admin dashboard. Choose the destination account, write the copy, and add a public HTTPS image URL when the channel needs an image. Save the draft, review the content and account, then schedule it in Nairobi time. Drafts never enter the delivery queue. A scheduled post can be cancelled before the worker claims it.

The queue can submit text and one image to supported automatic Buffer destinations. The platform still applies its own content and media requirements. Accounts that require someone to finish the post manually do not enter the automatic publishing path. [Buffer publishing and channel requirements](https://developers.buffer.com/guides/posts-and-scheduling.html)

## Connect the publisher

1. Connect the brand destinations in Buffer and get their channel IDs. Create a Buffer API key that can read channels and read and write posts. For image posts it also needs access to read and write assets. [Buffer API authentication](https://developers.buffer.com/guides/authentication.html) · [Buffer media hosting](https://developers.buffer.com/guides/hosting-media.html)
2. Set `BUFFER_API_TOKEN` through Fly runtime secrets. Set `SOCIAL_BUFFER_CHANNELS` to a JSON array of account choices, for example `[{"id":"YOUR_BUFFER_CHANNEL_ID","label":"MitaSafi Facebook Page","requiresImage":false}]`. Use `requiresImage: true` for accounts that require an image. Set a separate entry for each account.
3. Apply the queue migration and deploy the corresponding application. Run the GitHub **Publish scheduled social posts** workflow in `preview` mode to check the due count. Preview does not claim posts or contact Buffer.
4. When the intended destinations and queued copy are approved for live publishing, set Fly runtime `SOCIAL_PUBLISHING_ENABLED=true` and GitHub repository variable `SOCIAL_PUBLISHING_CRON_ENABLED=true`. The workflow uses the existing `SITE_URL` and `CRON_SECRET` and checks every five minutes. Due posts can become public when both switches are enabled.

## Interpret results

- **Scheduled** means MitaSafi has an approved post waiting for its scheduled time.
- **Submitted** means Buffer returned a post ID. MitaSafi checks that ID in subsequent runs and marks it **Published** only after Buffer reports delivery.
- **Failed** means a delivery failure was confirmed. Resolve the cause before scheduling a new draft.
- **Needs review** means the worker could not determine whether Buffer accepted the submission. Check Buffer and the destination for the post before scheduling another copy. The worker leaves an ambiguous attempt closed to automatic replay. [Buffer write and retry guidance](https://developers.buffer.com/guides/efficient-api-usage.html)

Pause future claims by turning off either enable switch. A post already submitted to Buffer may still publish. Check Buffer directly when a post needs to be stopped after handoff.

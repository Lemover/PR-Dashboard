# PR Dashboard for Paseo

Discover GitHub pull requests, track your review queue, and open a Codex review session for a specific PR revision. PR Dashboard runs inside Paseo.

## Install

Use Paseo 0.22.3 or later with Node.js 24 or later and a configured Codex model. Install GitHub CLI on the Paseo daemon host and sign in as the account that runs the daemon.

```sh
gh auth login --hostname github.com
gh auth status --hostname github.com
```

From the root of this repository on the daemon host, run the following commands. Approve the installation when prompted.

```sh
paseo plugin install "$(pwd)"
paseo plugin ls pr-dashboard
```

Open **PR Dashboard** from the Paseo sidebar or Command Center. Select **Set reviewer**, enter the GitHub username whose review status you want to see, and select **Save reviewer**. This also sets the initial Discover user. Discover accepts a separate search username.

Use **Agent model** and **Thinking effort** in the toolbar to configure new PR review, discovery, and summary sessions. **Paseo default** follows the host's default Codex model. The effort picker shows the available levels for the active model. **Automatic** uses the model default for reviews and prefers Low for discovery and summaries when available. An unavailable saved level also uses automatic effort. Reopening a review for the same revision resumes its original session. A new revision uses the current settings.

### Code Review integration

For GitHub diffs, line comments, and follow-up threads inside Paseo, enable a compatible **Code Review** plugin on the same daemon. The review agent needs `code_review_read_pr` to capture a GitHub PR snapshot, `code_review_publish` to display the snapshot with annotations, and `code_review_update` to continue the discussion. Check that the companion version advertises GitHub PR snapshots. Tracking, search, and discovery rules can run with PR Dashboard alone.

## Use the dashboard

- In **Pull requests**, paste a GitHub PR URL and select **Track PR**. The board groups tracked PRs into **To review**, **Reviewed**, **Approved**, **Merged**, and **Closed**. Use **Mark reviewed** when your review is complete and **Mark unreviewed** to clear the mark. The **Reviewed** and **Unreviewed** filters use this local mark. GitHub approval, merge, and close statuses have their own columns. Search by repository, author, title, summary, label, or discovery rule. Use **Refresh shown** to reload the visible cards and detect new revisions.
- In **Discover**, the default query is `is:pr state:open involves:<reviewer>`. Choose a different GitHub user or switch to **Author**, **Review requested**, or **Reviewed by**. Add qualifiers such as `repo:owner/repo` or `label:documentation` to narrow results. Each GitHub page contains up to 100 results. Use **Next GitHub page** to continue or refine the query to browse beyond GitHub's 1,000-result search cap.
- Discover groups results into **Untracked**, **Tracked**, **Commented**, **Approved**, **Merged**, and **Closed**. Open PRs you have yet to track stay in **Untracked**, with GitHub review status visible on the card. Merged and closed PRs use their own columns when the query includes them. A tracked card also shows your local **Reviewed** mark and lets you change it. Select **Track** to add an individual PR, or use the eye icon to hide it locally. **Show hidden** lets you restore it.
- In **Rules**, choose **New rule**, give it a name, and save a prompt such as `Find up to five open PRs in OWNER/REPO requesting a review from REVIEWER.` Replace `OWNER/REPO` and `REVIEWER` with your own values. Select **Run rule** to collect matches into the inbox. Use **Open run session** to inspect the search and selection.

In **Discover** and **Pull requests**, use the expand button in any column header to browse its cards in a scrollable grid. Wider windows fit more cards side by side. Select another column above the grid or use **All columns** to return to the compact board.

### Review a PR

1. Select **Start Review** on a card. From Discover, use the arrow on the card to open the prepared session. From **Pull requests**, you can open the card to start and enter a session in one step.
2. In the PR workspace, open **Code Review** for the revision snapshot and line annotations. The review prompt requests Simplified Chinese explanations with English technical terms, applicable ISA manual references, and architecture context. Use the panel's threads to ask follow-up questions. Review sessions use Codex `auto-review`.
3. Select **Update Review** once a session exists to check GitHub for a newer head. A different head gets a new session in the same PR workspace. The dashboard reuses the existing session if the head is unchanged.

## Data and authentication

The dashboard stores tracked PRs, manual review marks, reviewer and agent model settings, rules, summary caches, and hidden results in `$PASEO_HOME/plugin-data/pr-dashboard/board.sqlite3`, defaulting to `~/.paseo/plugin-data/pr-dashboard/board.sqlite3`. Existing PRs start unmarked. A mark persists when GitHub status or the PR revision changes, and when you archive or restore a PR. Each PR gets a separate workspace under `~/work/prissue`.

GitHub requests prefer authenticated `gh api` and can fall back to anonymous `curl` for public access. The daemon uses `proxychains` if it is installed. To diagnose request throttling, run `gh api rate_limit --jq '.resources | {core, search}'` on the daemon host. A rate-limit error includes the retry time. Check repository access or organization SSO for permission errors.

Automatic Simplified Chinese summaries use the titles and descriptions of PRs whose base repository GitHub confirms is public. Discovery rules can pass search results from repositories accessible to the authenticated account to Codex. When you start a review, the review agent can read the PR and generate its summary, including for private repositories it can access.

## Develop

```sh
npm ci
npm run typecheck
```

Use `paseo plugin reload pr-dashboard` after editing a locally installed copy. The client UI is in `client/`, the daemon logic in `server/`, and the shared RPC contracts in `shared/contracts.ts`.

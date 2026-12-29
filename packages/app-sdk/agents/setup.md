# Set up a gateway with one app

Prepare each step in order. Stop at every Person step and ask the person to perform it in their own trusted interface. Wait for confirmation before continuing. Never request or display passwords, private keys or recovery codes. Skip an optional step only when the person confirms it is unnecessary.

## 1. Agent checks the local tools

Inspect the installed CLI with `ever one --version` and confirm a new project directory is available. Check that the CLI reports a version. Way back is to leave the machine unchanged. Stop here if the tool is missing or the folder is already in use.

## 2. Person creates accounts and signs in

Create only the required accounts and sign in. Check that the intended workspace and owner are visible. Way back is to sign out and leave the workspace unused. Stop here if the account, owner or workspace is wrong.

## 3. Person secures recovery

Store recovery codes privately using the account’s recovery process. Check that recovery is configured without sharing any value. Way back is to use the account’s own recovery settings to replace exposed codes. Stop here if access cannot be recovered safely.

## 4. Person decides on payment

Review any payment requirement, spending limit and renewal terms. Check the chosen budget before accepting costs. Way back is to decline the offer or use the provider’s cancellation process and check remaining charges. Stop here if cost or renewal is unclear.

## 5. Agent prepares one local app

Follow the [build prompt](build.md). Check that tests, local preview, health and a denied request all pass. Way back is to stop the local process and keep the files for review. Stop here if any check fails.

## 6. Person reviews the domain

If a custom domain is needed, record the current name servers and DNS settings privately before changing them. Check that existing services still resolve. Way back is for the domain owner to restore the previous settings if needed. Stop here if ownership or recovery is unclear.

## 7. Person approves cloud rights

Review the proposed cloud rights for the chosen gateway and target. Approve only the required scope. Check the account, target and grant list. Way back is to withdraw the new grant after checking what relies on it. Stop here if the request exceeds the plan.

## 8. Agent prepares a review

Present the gateway, app, access, cost, data and recovery plan. Check it against the local test results and [security review](security.md). Way back is to revise the proposal without applying it. Stop here if a permission, finding or cost is unresolved.

## 9. Person accepts the plan and deploys

Review each requested right and accept the plan only if it matches the intended change. The person approves each deployment and starts it in the chosen target’s trusted interface. Check that the gateway reports the expected app and release. Way back is to stop before applying, or have the owner follow the reviewed recovery procedure if already applied. Stop here if the plan, release or target changes.

## 10. Agent verifies the result

Use only authorized read access to inspect health, the app’s availability and the expected access restrictions. Check that the owner can open the app and that a visitor cannot perform a protected action. Way back is to end the check and hand recovery to the owner. Stop here if health or access differs from the plan. Report the result and any remaining risk.

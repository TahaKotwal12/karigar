# Error messages

Every error and warning Karigar can show you, why it appears and what to do.
"…" stands for a part that is filled in, such as a name or a number.

Where to look for more detail: the **Karigar** output panel (View > Output), and
**Karigar: Export Debug Bundle** for a bug report.

Not listed here: replies from a tool to the model (they can appear inside a tool
card in the chat; the ones you can see after attaching a file with @ are
listed), and the model's own words. Provider error details are only in the log.

## Keeping this list complete

`test/unit/docs/errors.test.ts` reads every sentence in `src/` and
`webview/src/`. Each one must be in a table below, or in
`test/unit/docs/notErrors.json` if it is not an error. So when you add or reword a
message, update one of the two. The test sees text of two words or more that
ends like a sentence, starts with a capital, or has four words or more. So very
short lower-case reasons (such as "fork bomb" or "network path", shown inside a
"Blocked…" message) are not all listed one by one.

A good message says what happened and what to do next, and why when that is not
obvious.

## The AI provider

| What you see | Why | What to do |
|---|---|---|
| The provider rejected your API key. Check the key and try again. | The key is wrong, expired, or belongs to another provider. | Run "Karigar: Set API Key" and paste the key again. |
| The provider says you are sending too many requests. … | You reached the provider's rate limit (free tiers are small). | Wait, then send again, or pick another model. |
| Today's limit for this model is used up. Try again …, or pick another model now. | The free (or paid) allowance for one day is gone. | Pick another model in Settings, or come back later. For free Gemini, the `flash-lite` models allow the most. |
| Pick another model in Settings, or come back later. | The advice under the message above. | Do what it says. |
| The provider's request limit was reached. Waiting …, then carrying on by itself. | Free tiers allow only a few requests a minute. | Nothing: Karigar carries on by itself. Press Stop if you do not want to wait. |
| The provider did not answer properly. Trying again in …. | The connection or the provider had a problem. | Nothing: Karigar tries again a few times by itself. |
| The conversation is too long for this model. Start a new task or pick a bigger model. | The chat no longer fits what the model can read at once. | Start a new task or pick a model with a bigger context window. |
| The request took too long and was stopped. Try again. | The provider did not answer in time. | Try again; for a model on your computer, pick a smaller one. |
| Could not reach the provider. Check your connection and the base URL. | No internet, wrong address, or the local server is not running. | Check the connection and the base URL; start Ollama or LM Studio if you use them. |
| The provider returned an error (status …). Try again or check your settings. | The server answered with an error code. | Try again; check the model name and settings. The Karigar output panel has the status. |
| The reply from the provider was cut off or unreadable. Try again. | The connection broke, or the server sent something unexpected. | Try again. |
| The model's reply was far too long, so Karigar stopped it. Ask for a smaller step, or pick another model. | The model kept writing past Karigar's safety limit. | Ask for a smaller step, or pick another model. |
| The provider blocked this reply with its safety filter. Reword the request or pick another model. | The provider's own filter refused the content. | Reword the request or pick another model. |
| The model wrote a tool request Karigar could not read. If it keeps happening, pick another model. | The model did not follow the tool format. | Send again; if it keeps happening, pick another model. |
| The task was stopped. | You pressed Stop. | Nothing, unless you want to send the request again. |
| The provider settings are not valid. Open Karigar settings and check them. | A saved provider has a bad address or type. | Open Karigar Settings and correct it. |
| This provider uses plain http, so others on the network can read what is sent, including your key. | The address is not encrypted. | Use an https address, unless the server is on your own computer or a network you trust. |
| A model's price is not known, so the money limit only counts the priced part. Add a token limit. | Karigar has no price for this model, so it cannot count its cost. | Set a token limit as well, in Settings under Budget. |
| The rules, attached files or latest step are too big for this model, which may refuse them. | Even the newest content does not fit the model. | Attach fewer files, shorten the rules file, or pick a bigger model. |
| The summary could not be written, so older steps were simply removed. | Karigar tried to shorten a long chat and the model failed. | Nothing needed; ask Karigar to re-read a file if it forgets something. |
| Older steps were removed to save space. Re-read files if needed. | The chat grew too long for the model. | Nothing needed; start a new task if answers get worse. |
| … Part of the reply was not shown. | The reply broke off with a problem named just before this sentence. | Follow the advice in the first part, then ask again. |
| The reply was cut off. Asking the model again. | The model hit its length limit in the middle of a step. | Nothing: Karigar asks again by itself. |

## Chat

| What you see | Why | What to do |
|---|---|---|
| That file is not a picture Karigar can send. Pick a PNG, JPEG or WebP file. | The file is another kind, whatever its name says. | Save it as PNG or JPEG and attach it again. |
| That picture is too large. Pick one under 3.75 MB, for example a smaller screenshot. | Providers refuse bigger pictures. | Crop it or take a smaller screenshot. |
| I left the pictures out of this chat. If the model cannot see pictures, pick one that can, start a new chat and attach them again. | The request with pictures failed; the real reason is written before this sentence. | Fix that reason, or pick a model that can see pictures, then start a new chat and attach them again. |
| That file was not added. Pick a PNG, JPEG or WebP picture. | The file is not a picture of a kind Karigar sends. | Save it as PNG or JPEG and attach it again. |
| That picture is too large. Pick a smaller screenshot. | It is still too big after being made smaller. | Crop it and attach it again. |
| That file could not be read. Try again. | The file moved or is locked. | Attach it again. |
| Voice typing could not be opened. Click in the box, press the Windows key and H, then speak. | The computer is not Windows, or its rules block the helper that presses the keys. | Press the keys yourself, or type. |
| A message can carry at most … files. | More files or pictures were chosen than one message may hold. | Send them in two messages. |
| That file is too large. Pick one under 10 MB. | The attached file is bigger than 10 MB. | Attach a smaller file, or put it in the project and ask Karigar to read it. |
| That document could not be opened. Check that it opens in its own program, then try again. | The Word, Excel or PowerPoint file is damaged, locked with a password, or not what its ending says. | Open it in its program, save a fresh copy and try again. |
| That is an old Office format. Open it and save it as .docx, .xlsx or .pptx. | .doc, .xls and .ppt are not read. | Save it in the newer format. |
| That document is too large to open safely. Try a smaller one. | It unpacks to far more than a normal document. | Split it into smaller files. |
| The PDF could not be read. Try another PDF, or paste its words into the chat. | The PDF is damaged or password protected. | Remove the password or paste the words. |
| PDF support is not available here. Try again after reloading the window. | The PDF part of the extension did not load. | Reload the window, or reinstall the extension. |
| No words were found in that document. It may be a scan: try attaching a screenshot of the page. | A scanned PDF holds pictures of words, not words. | Attach a screenshot and use a model that can see pictures. |
| That kind of file cannot be read. Pick a document, a text file or a picture. | It is a program, archive, sound, video or other file without words. | Attach a supported file. |
| Stopped: the model repeated the same step … times in a row. | The model was stuck in a loop. | Say what to do differently, or pick another model. |
| Stopped: your limit was reached. | A token, money or step limit you set was reached. | Raise it in Settings under Budget, or start a new task. |
| Stopped: the model did not use a tool. | A Pipeline role answered without acting or finishing. | Run it again, or pick another model. |
| The reply was cut off at the length limit of the model. Send "go on" for the rest. | The answer was longer than the model may write at once. | Send "go on". |
| The model described a step but did not take it. Send "go on", or pick another model. | It said what it would do and then did not use a tool. | Send "go on", or choose a model that handles tools better. |
| No files were changed. To save this code, send "save it to a file". | In Act mode the model printed code instead of writing it. | Ask it to save the code, or copy it yourself. |
| The model sent an empty reply. Send your message again, or pick another model. | The AI service answered with nothing. | Send again, or choose another model. |
| Stopped after … steps. Send a message to let it carry on. | The step limit for one request was reached. | Send a message to let it carry on. |
| Karigar is still working. Press Stop first. | A run is going. | Wait, or press Stop. |
| Karigar is still working. Press Stop before switching between Ask and Act. | The mode cannot change during a run. | Press Stop, then switch. |
| Stop the current run before opening another chat. | A run is going. | Press Stop, then open the chat. |
| Karigar is working. Stop it before opening another chat. | A run is going. | Press Stop, then open the chat. |
| Something went wrong inside Karigar. Start a new chat and try again. | A bug in Karigar. | Start a new chat. If it repeats, run "Karigar: Export Debug Bundle" and report it. |
| This chat was cut off last time. A command or file change it was doing may be half done. Check your files before repeating it. | VS Code closed while Karigar was working. | Check the files before asking for the same step again. |
| Karigar was closed before this finished. It may have partly run: check before repeating it. | VS Code closed while a step was running. | Check what it did before repeating it. |
| That chat could not be opened. | The saved chat is missing or damaged. | Pick another chat, or start a new one. |
| That chat could not be deleted. Close other windows using this folder and try again. | The file is locked or the folder cannot be written. | Close other windows using the folder and try again. |
| That chat belongs to another folder. | Chats are kept per folder. | Open that folder first, then pick the chat. |
| This chat could not be saved to disk. Check your free disk space and folder permissions. | The disk is full or the folder cannot be written. | Free space or fix permissions; the chat on screen still works. |
| Could not load your saved chats. | The saved list could not be read. | Press Try again. |
| No AI model is set up yet. | No provider has been added. | Run "Karigar: Set API Key", or turn on karigar.demoMode to try the demo. |
| No model is set up yet. Run "Karigar: Set API Key" from the Command Palette. | /model was used before any provider was added. | Run "Karigar: Set API Key" from the Command Palette. |
| Karigar needs a folder to work in. | No folder is open. | Use File > Open Folder, then send again. |
| Karigar works in one folder at a time, here "…". It does not read or change the other folders. To work in another one, open it on its own. | Your window has several folders. | Open the folder you want to work in on its own. |
| This folder is not trusted, so only Ask mode works here. | VS Code has not been told to trust the folder. | Trust it (banner at the top of VS Code) to use Act and Pipeline. |
| This folder is not trusted, so only Ask mode works. Trust the folder to use Act and Pipeline. | Same: the folder is not trusted. | Trust the folder to use Act and Pipeline. |
| This folder is not trusted, so only Ask mode works. Ask can read your files but cannot change them or run commands. | Same: the folder is not trusted. | Trust the folder with the banner at the top of VS Code. |
| Trust this folder to use this mode. | A switched-off mode button in an untrusted folder. | Trust the folder. |
| There is no command /…. Type /help to see the commands. To send it as a message, put a word before it. | The word after "/" is not a command. | Type /help; to send it as a message, put a word before it. |
| No such command. Type /help to see them. | The word after "/" is not a command. | Type /help to see the commands. |
| /… did not work. Try it again. | A slash command failed. | Try it again; the Karigar output panel has details. |
| … (The words after /pipeline were not used: type them in the Pipeline box.) | /pipeline only switches the mode. | Type the request in the Pipeline box. |
| Could not search your files. Keep typing to try again. | The file search for "@" failed. | Keep typing to try again. |
| … not used: this folder is not trusted, so its rules are not given to the model. Trust the folder to use them. | Rules files of untrusted folders are not given to the model. | Trust the folder to use them. |
| This folder is not trusted, so its rules files are not read. Trust the folder to use them. | The folder is not trusted. | Trust the folder. |
| … was not used: … | A rules file could not be read; the reason follows. | Fix what the reason says. |
| … was left out: the rules are already too long. | The rules files together are over the limit. | Shorten your rules files. |
| … is long and was cut short. | One rules file is over the limit. | Shorten it, putting the most important rules first. |
| @… was left out: too much is attached. | The files added with @ are too big together. | Attach fewer or smaller files. |
| @…: … | A file you attached with @ could not be added; the reason follows (see the next rows). | Follow the reason, or attach another file. |
| "…" does not exist. Use list_files to see what is there. | The attached path is wrong. (The last part is worded for the model.) | Check the name; pick it from the @ list. |
| "…" is excluded by the project's ignore rules. Work without it. | The file is on your ignore list. | Attach another file, or remove it from the ignore rules. |
| "…" is a binary file, not text, so it cannot be read. | Only text can be attached. | Attach a text file. |
| "…" is too large to read (over 10 MB). Try search_files on a smaller file. | The file is too big. | Copy the part you need into your message. |
| The user did not allow reading "…". Continue without it. | You rejected the read. | Nothing; attach it again if you change your mind. |
| The problem list is not available yet. | @problems is not built yet. | Copy the problem text into your message. |
| Stopped: …. | A limit you set was reached; the next rows are the reasons. | Raise it in Settings under Budget, or start a new task. |
| the limit of … tokens was reached | Your token limit. | Raise it, or start a new task. |
| the limit of $… was reached | Your money limit. | Raise it, or start a new task. |
| Could not copy | The clipboard refused the code block. | Select the code and copy it yourself. |
| it leads to a file that holds secrets | A rules file points at a secrets file. | Point it at an ordinary file. |
| it leads to a file the ignore rules hide | A rules file points at an ignored file. | Point it elsewhere or change the ignore rules. |
| it is not a file | A rules file name belongs to a folder. | Rename the folder or add a real file. |
| it is over 1 MB | A rules file is too big. | Shorten it. |
| it is not text | A rules file is not readable text. | Save it as plain text. |

## Files, approvals and checkpoints

| What you see | Why | What to do |
|---|---|---|
| Karigar blocked this action to keep your project safe. If you really need it, do it yourself. | A safety rule refused it, for example a path outside your project. | Use a file inside the project, or do it yourself. |
| That file or folder does not exist. Check the path. | The path is wrong or the file was moved. | Check the path. |
| That path is a folder, not a file. Pick a file. | A file was expected. | Pick a file. |
| That path is a file, not a folder. Pick a folder. | A folder was expected. | Pick a folder. |
| That folder is not empty. Empty it first. | Only empty folders can be removed this way. | Empty it first. |
| A folder cannot be moved inside itself. Pick another place. | The destination is inside the source. | Pick another place. |
| That file or folder cannot be opened (no permission, or in use). Close programs using it, check its permissions and try again. | The system refused access. | Close programs using it, check permissions, try again. |
| Blocked: the … role tried to write "…". … | A safety rule: for example the Developer may not change tests, and the Reviewer may not write at all. | Nothing: it was refused. If it keeps happening, make the task clearer. |
| Blocked a command: …. | The command is on the list Karigar never runs. | If you need it, run it yourself in a terminal. |
| Blocked: …. | A command was refused or needs care; the reason follows (next rows). | If you really need it, run it yourself. |
| nested too deeply to check | The command hides commands inside commands. | Use a simpler command. |
| too long to check | The command line is too long. | Split it up. |
| runs a downloaded script | Downloading and running code is never allowed. | Download it, read it, then run it yourself. |
| writes into a system folder | System folders are off limits. | Do it yourself if you must. |
| defines a git alias that can hide a command | Aliases could disguise a command. | Write the full command. |
| forced or deleting git push | It can destroy work on the server. | Run it yourself if you are sure. |
| git push is switched off | Karigar never pushes. | Push yourself. |
| "…" is never allowed | The program is on the blocked list (for example shutdown). | Run it yourself if you are sure. |
| would delete a system or home folder | It would destroy far more than the project. | Check the path; do it yourself if you must. |
| would change permissions of a system folder | Same idea, for permissions. | Do it yourself if you must. |
| path is outside the workspace | Karigar only touches your open folder. | Copy the file into the project. |
| a link leads outside the workspace | A shortcut file points elsewhere. | Use the real file inside the project. |
| link that points nowhere | A broken shortcut. | Fix or remove it. |
| empty or broken path | The path cannot be understood. | Check the path. |
| colon in a file name | Such names are unsafe on Windows. | Rename the file. |
| file name ends with a dot or space | Windows would silently change the name. | Rename the file. |
| short (8.3) file name | Old-style short names can disguise a file. | Use the full name. |
| Not allowed. | A step in a Pipeline role was refused without a reason. | Nothing; open that role's details if the task fails. |
| The diff could not be opened. The changes are listed on the approval card. | VS Code could not show the comparison. | Read the changes on the approval card. |
| Undo covers only the files Karigar edits here, not what commands or plug-ins change. | Full restore points are off in this chat (a very big project, or no git); the reason is shown with it. | Commit your work with git before letting commands run. |
| Checkpoints are off for this project: …. | Git is missing or the project cannot be snapshotted; the reason follows. | Install git or fix the reason; until then undo with your own tools. |
| this project has more than … files | A reason for "Checkpoints are off": too many files. | Add build or data folders to .gitignore. |
| its files are too large (over … MB) | A reason for "Checkpoints are off": too much data. | Add big files to .gitignore. |
| git failed three times in a row | A reason for "Checkpoints are off". | Check that git works in a terminal, then restart VS Code. |
| network folders are not supported | A reason for "Checkpoints are off". | Work on a copy on your own disk. |
| the workspace is a whole drive | A reason for "Checkpoints are off". | Open a project folder instead. |
| git 2.32 or newer was not found | A reason for "Checkpoints are off". | Install or update git. |
| Karigar's storage folder is inside this workspace | A reason for "Checkpoints are off": the open folder contains Karigar's own storage. | Open a smaller folder. |
| git was not found | Git is not installed or not on the PATH. | Install git and restart VS Code. |
| Checkpoints do not cover folders with their own git repository: … | Nested repositories are skipped. | Commit or back up those folders yourself. |
| This checkpoint could not be saved, so this step cannot be undone. | The snapshot step failed. | Commit your work with git before going on. |
| Checkpoints are switched off for this project, so there is nothing to use. Undo with your own git, or by hand. | Checkpoints were turned off earlier. | Undo with your own git, or by hand. |
| Karigar could not finish the checkpoint step. Your own git history is untouched. Try again. | A git command behind the checkpoint failed. | Try again; your own git history is not touched. |
| That checkpoint does not exist. Pick another one from the list. | The snapshot is gone or the id is wrong. | Pick another one from the list. |
| The restore stopped partway. Close programs using these files, then restore the "before restore" checkpoint to undo it. | Some files could not be written. | Close programs using them, then restore the "before restore" checkpoint. |

## Pipeline: starting and answering

| What you see | Why | What to do |
|---|---|---|
| A pipeline run is already going. Press Stop first. | Only one run at a time. | Wait, or press Stop. |
| This folder is not trusted, so the Pipeline cannot run here. Trust the folder (the banner at the top of VS Code) to use it. | The folder is not trusted. | Trust it with the banner at the top of VS Code. |
| Something went wrong inside Karigar. Try again. | A bug in Karigar. | Try again; if it repeats, send a debug bundle. |
| That question is no longer open. Answer the one shown now. | The run moved on before your click arrived. | Answer the question shown now. |
| That answer does not fit this question. Use the buttons under the question. | The click was for an older question. | Use the buttons under the question. |
| That was a demo run. It cannot be resumed or restored: start a new demo instead. | Demo runs are not kept for resuming. | Start a new demo. |
| That checkpoint does not belong to this run. Pick one listed under this run. | The list on screen is out of date. | Pick a checkpoint listed under this run. |
| Going back to a checkpoint is not available here. Open the project folder in VS Code and try again. | No project folder to restore into. | Open the project folder and try again. |
| The project could not be put back. Nothing was changed by this click. Close programs using these files and try again. | A file could not be written during restore. | Close programs using the files and try again. |
| The report could not be opened. Try again. | VS Code could not open the report file. | Try again. |
| This run has no proof report yet. It is written when the run ends. | The run has not ended. | Wait for it to finish. |
| There is no proof report yet. Finish a pipeline run first. | No pipeline run has finished. | Finish a run first. |
| The saved runs could not be read. Restart VS Code and look again. | The storage folder could not be read. | Restart VS Code and look again. |
| The list of earlier runs could not be read. | Same, on the Pipeline screen. | Press Try again. |
| The report could not be read. | The saved report is missing or damaged. | Press Try again. |
| This run has no report. | The run ended before a report was written. | Start a new run if you need proof. |
| The summary could not be copied. Select the text and copy it yourself. | The clipboard refused. | Select the text and copy it yourself. |
| The run tried to move to a step that does not follow from where it is. Start a new run, and please report this. | A bug in Karigar's run bookkeeping. | Start a new run and report it. |
| The saved run is damaged and cannot be opened. Start a new run. | The run file was changed or only half written. | Start a new run. |
| That run was not found. Pick one from Earlier runs, or start a new run. | The run was deleted. | Pick one from Earlier runs, or start a new run. |
| The run holds something too large or not valid, so it cannot be saved. Start a new run with a smaller request. | The run data passed a size limit. | Start a new run with a smaller request. |
| This run stopped partway (the editor was closed or crashed). Nothing is working on it now. | VS Code closed during the run. | Press Resume this run. |

## Pipeline: while a run works

| What you see | Why | What to do |
|---|---|---|
| The planner did not produce a usable plan: … | The model's plan was not in the required shape, even after a retry. | Try again, make the request clearer, or pick a stronger model for the Planner. |
| The planner asked a question the run cannot answer: … | The request was unclear to the Planner. | Start again, with the answer in your request. |
| The … asked a question and the run cannot answer it: … | A role needed information; the question follows. | Edit the task to include the answer, then retry. |
| The … could not work: … | The model or provider failed for that role. | Follow the reason shown, then retry. |
| The run stopped. … | An error ended the run; it is named in the second part. | Fix what it says, then start a new run. |
| A step could not be completed. … | An error stopped one task. | Follow the reason shown, then retry the task. |
| Something unexpected went wrong. Start a new run. | A bug or a system problem with no clearer name. | Start a new run; check the Karigar output panel. |
| Something unexpected went wrong. Try the task again. | Same, for one task. | Retry the task. |
| The proof report could not be written. Check your free disk space. The changes themselves are not affected. | The disk is full or the folder cannot be written. | Free space; your changes are not affected. |
| The token limit for this run (…) was reached. | Your token budget was used up. | Choose to continue, or stop and raise the limit. |
| The money limit for this run ($…) was reached. | Your money budget was used up. | Choose to continue, or stop and raise the limit. |
| No automated tests were run, so this result is UNVERIFIED. | There was no test command. | Set karigar.testCommand, or check the work by hand. |
| UNVERIFIED: no automated tests were run. | Same. | Check the work by hand. |
| UNVERIFIED: no automated tests were run for this task. | Same, for one task. | Check that task by hand. |
| No automated tests ran: this task is UNVERIFIED. | Same, for one task. | Check that task by hand. |
| You chose to go without automated tests: the result is UNVERIFIED. | You chose to go on without tests. | Check the work by hand. |
| No test command was found. Choose one, or choose to go without tests. | Karigar could not work out how to run your tests. | Give a command, or choose to go without tests. |
| The test command must be one short line. | The command typed was empty, too long or had line breaks. | Type one short line. |
| The tests were stopped because they ran too long. | They passed the command time limit. | Raise the limit in Settings under Safety, or run fewer tests. |
| The tests failed to run properly (not because a test failed). They may have an error. | The test run itself broke. | Run the command yourself and fix what it reports. |
| The tests did not run. … | The test command could not be started; the reason follows. | Fix what the reason says. |
| Baseline run: … | The test run before coding went wrong; the reason follows. | Read the reason; retry if the tests could not run. |
| The tests already pass before any coding…, so they may not test anything new. | The new tests may not test the new behaviour. | Read the tests before trusting the result. |
| The command exited with success but its output mentions … failed tests. The exit code was trusted. | The command reported success although the text mentions failures. | Run the tests yourself to confirm. |
| The command passed but ran no tests. | The command found no tests. | Check the test command. |
| … tests were skipped. | Some tests are marked to be skipped. | Check that none of them should have run. |
| The tester did not say which tests it wrote. | The Tester's answer was not in the required shape. | Look at the changed test files. |
| The tester finished without writing tests, so the task cannot go on. | The Tester produced no tests. | Retry, or edit the task to say what to test. |
| The tester named test files but no test file changed on disk. | The Tester's claim does not match the disk. | Check the test files yourself. |
| The architect stopped early, so there is no design to follow. | The Architect hit a limit. | Nothing needed; read the result more carefully. |
| The developer stopped early (…). | The Developer hit a limit; the reason follows. | Retry, or make the task smaller. |
| The reviewer did not give a clear verdict, so the change was not accepted. | The Reviewer's answer was not in the required shape. | Retry, or pick a stronger model for the Reviewer. |
| The reviewer asked for changes. | The change did not pass review. | Nothing: Karigar retries; if it gives up, edit the task. |
| … The limit of … attempts was reached. | The task failed every allowed try. | Retry, edit, skip or stop. |
| The developer step … test files: …. Tests are only meant to be changed by the tester. | Tests were changed while the code was written. | Open the listed test files and check what changed. |
| There are too many files to check them all, so the test tamper check is incomplete. | The project is too large for the full tamper check. | Look at the changed test files yourself. |
| That task is not in the plan. | The plan changed before your click arrived. | Look at the current plan. |
| That task is not valid (…). Every task needs a title and at least one check. | A task is missing a title or a check. | Fill both in. |
| That position is not in the plan. | The plan changed before your click arrived. | Look at the current plan. |
| A plan needs at least one task. Edit it instead. | You tried to remove the last task. | Edit it instead. |
| A plan has at most … tasks. Delete one first. | Too many tasks. | Delete one first. |
| A plan needs 1 to … tasks. | The approved plan had no tasks or too many. | Change the number of tasks. |
| Every task needs at least one check. | A task has no "done when" line. | Add one. |
| Two tasks have the same id. | The plan data repeats a task. | Remove one of them. |
| The plan was not approved. | You cancelled at the plan step. | Start a new run when ready. |
| There is no plan. | The run reached building without a plan. | Start a new run. |
| That task is no longer in the plan. | The plan changed. | Look at the current plan. |
| There is no start-of-run checkpoint to go back to. Undo with your own git, or by hand. | Checkpoints were off when the run began. | Undo with your own git, or by hand. |
| The run was interrupted, so … was started again. | The run was resumed after VS Code closed, reloaded or crashed. | Nothing: check that step's files if it had run commands. |
| The role "…" is not set up. | A role the run needs has no definition. | Check your files in .karigar/agents. |
| The limit of … attempts was already used. | A resumed task had no tries left. | Retry or edit the task. |
| Planning was stopped. | You pressed Stop while the plan was written. | Start again when ready. |
| The last changes could not be undone. Your files were not removed; check them before trying again. | Putting the files back failed. | Check the files, and use your own git if needed. |
| Stopped. Some files may already be back. | You pressed Stop while an undo was running. | Check the files, then press Undo last changes again. |
| A pipeline run is working in this folder. Wait for it, or stop it, then undo. | Undo would pull files from under the run. | Wait or press Stop run, then undo. |
| The chat is putting files back. Answer it there, then try again. | You started a run while an undo was working. | Answer the undo's question in the chat first. |
| The run was stopped. | You pressed Stop. A stopped run cannot be resumed. | Start a new run; "Go back" in the pipeline view can undo its changes. |
| The run was stopped at a failed task. | You chose Stop when a task failed. | Start a new run when ready. |
| The run was stopped at the budget limit. | You chose Stop at the budget limit. | Raise the limit in Settings, then start again. |
| The budget limit was lifted by you for the rest of this run. | You chose to continue past the limit. | Nothing; watch the totals. |
| The run was stopped: no test command. | You chose Stop when asked for a test command. | Set karigar.testCommand, then start again. |
| You went back to how the project was before this run. | You chose Restore at the end of a run. | Nothing: your files are as before the run. |

## Pipeline: why a report is not "verified"

| What you see | Why | What to do |
|---|---|---|
| No automated tests were run, so nothing here is proven to work. | No tests were run. | Check the work by hand, or set a test command and run again. |
| Test files were changed while the code was written, so the test result cannot be trusted. | Test files changed while the code was written. | Read the changed tests before relying on the result. |
| The run did not finish normally (it was stopped or its changes were put back). | It was stopped or its changes were put back. | Start a new run. |
| The run ended early, because a helper could not go on: … | The AI service stopped answering, for example because a free limit was used up. The message after the colon says what. | Follow that message, then run the task again. |
| The final check of the whole project did not run. | The run ended before the last test run. | Run your tests yourself. |
| Some tasks did not pass. | At least one task failed its checks. | Open the report, fix or rerun those tasks. |
| The final check of the whole project failed. | The tests of the whole project fail. | Read the test output in the report, or press Restore. |
| The diff was cut because it is very long. | The change is too big to show whole. | Use your own git or editor to see all of it. |
| Karigar could not find a command that runs your tests. Without one, the result cannot be proven. | No test command was detected. | Type one, continue without tests, or stop. |
| A task did not pass after … attempt…. … Retry it, change it, skip it or stop. | The task used all its tries. | Retry, change it, skip it or stop. |
| The spending limit was reached | Your token or money limit was hit during a run. | Continue or stop. |
| Not proven. | The run ended without proof. | Read the report's warnings. |
| No checkpoint from before the run was kept. Use "Go back" in the pipeline view to return to a later one. | The first snapshot is missing. | Use a later checkpoint, or your own git. |
| ✗ Failed. | The run ended with a failure. | Read the warnings above it and the report. |

## Pipeline: the plan form

| What you see | Why | What to do |
|---|---|---|
| The plan needs at least one task. | All tasks were removed. | Add a task. |
| A plan can have at most … tasks. | Too many tasks. | Remove one. |
| Task … needs a title. | A task title is empty. | Type one. |
| Task … needs at least one "done when" line. | A task has no check. | Add a line saying how you know it works. |
| Task … has more than 50 "done when" lines. | Too many lines. | Shorten the list. |
| Task … has a title or line that is too long. | Over the size limit. | Shorten it. |

## Custom role files (.karigar/agents)

| What you see | Why | What to do |
|---|---|---|
| unknown setting …. Allowed: name, base, description, tools, writeScope, model, maxIterations | A role file has a setting Karigar does not know. | Use one of the names listed. |
| The block at the top starts with "---" but never ends with a line holding only "---". | The block at the top of the file is not closed. | Add a line with only "---" after it. |
| The block at the top is longer than … lines. | Too many settings lines. | Shorten the block. |
| …: expected "name: value". | A line in the block has another shape. | Write it as name: value. |
| …: "…" appears twice. | A setting is repeated. | Keep one. |
| the file name must be lower case letters, digits, "-" or "_" (up to 32), and not "default", "agent" or "ask". | The file name is not allowed. | Rename the file. |
| "name" says "…" but the file is called "…". Remove "name" or rename the file. | "name" and the file name differ. | Remove "name" or rename the file. |
| "…" is a built-in role, so its base is itself. | A built-in role was given another base. | Remove the base line. |
| "writeScope: …" is not allowed: the … role has "…", and a role file can only keep that or use "none". | A role file cannot widen what a role may write. | Keep the built-in value or use "none". |
| the tool "…" is not available to the … role. Allowed: …. | The tool is not allowed for that role. | Use one of the tools listed in the message. |
| "…" cannot be used when writeScope is none. | A writing tool on a read-only role. | Remove the tool or change writeScope. |
| a new role needs a prompt: write it below the "---" block. | The text below the block is empty. | Write the prompt there. |
| the prompt is longer than … characters. | Over the size limit. | Shorten it. |
| the prompt uses {{…}}, which is not a known blank. Known: …. | A {{...}} word Karigar cannot fill. | Use one of the names listed. |
| … was ignored because this folder is not trusted. The built-in roles are used. | Role files of untrusted folders are not used. | Trust the folder. |
| … holds more than … role files; only the first … are read. | Too many files. | Remove some. |
| …: the file is over 32 KB. | Too big. | Shorten it. |
| …: the file could not be read as UTF-8 text. | Wrong text encoding. | Save it as UTF-8. |

## Settings: saved values that are wrong

| What you see | Why | What to do |
|---|---|---|
| karigar.… is not an object and was ignored. Fix it in settings.json. | A setting in settings.json has the wrong shape. | Fix it in settings.json. |
| karigar.….… is not valid; a careful value is used. Fix it in settings.json. | One value is out of range or the wrong type. | Fix it in settings.json. |
| karigar.providers is not a list and was ignored. Fix it in settings.json. | The providers setting is not a list. | Fix it in settings.json. |
| karigar.providers entry … is not valid or repeats an id. Fix it in settings.json. | A provider entry is broken or its id is used twice. | Fix or remove it in settings.json. |
| karigar.models "…" is not valid and was ignored. Fix it in settings.json. | A model setup is broken. | Fix or remove it. |
| karigar.roles.… names a model that does not exist. Fix it in settings.json. | A role points at a missing model setup. | Pick another model in Settings. |
| karigar.testCommand is not text and was ignored. Fix it in settings.json. | Wrong type. | Write the command as text. |
| karigar.testCommand must be one line and was ignored. Fix it in settings.json. | It has line breaks. | Write it on one line. |
| karigar.testCommand is longer than … characters and was ignored. Fix it in settings.json. | Over the size limit. | Shorten it, for example with a script. |
| Some saved settings were ignored: | Heading above the problems listed in this section. | Fix the listed settings. |
| karigar.providers is not a list, so Karigar will not overwrite it. Fix it in settings.json. | Karigar will not replace a value it cannot understand. | Fix it in settings.json. |
| karigar.… has the wrong shape, so Karigar will not overwrite it. Fix it in settings.json. | An import found a broken setting. | Fix it in settings.json, then import again. |
| karigar.roles or karigar.models is not an object, so Karigar will not overwrite it. Fix it in settings.json. | Karigar will not replace a broken value. | Fix it in settings.json. |
| karigar.safety is not an object, so Karigar will not overwrite it. Fix it in settings.json. | Same. | Fix it in settings.json. |
| karigar.budget is not an object, so Karigar will not overwrite it. Fix it in settings.json. | Same. | Fix it in settings.json. |
| karigar.models is not an object, so Karigar will not overwrite it. Fix it in settings.json. | Same. | Fix it in settings.json. |

## Settings, welcome card and API keys

| What you see | Why | What to do |
|---|---|---|
| Type the server address. | The box is empty. | Type the address. |
| Replace the YOUR-... part with your own name. | A placeholder is still in the address. | Put your own name there. |
| The address must start with http:// or https://. | The address has another start. | Add http:// or https://. |
| No password, "?" or "#" in the address: keys go in the key box. | The address holds a password or extra parts. | Remove them and put the key in the key box. |
| That does not look like an address. Type one like https://api.example.com/v1. | It cannot be read as a web address. | Compare it with the example in the message. |
| A key has no spaces or line breaks. Paste it again. | Something extra was pasted. | Paste the key again. |
| That key is too long. Paste only the key. | More than a key was pasted. | Paste only the key. |
| Type the model name. | The box is empty. | Type or pick a model. |
| Type the model name first. | A test needs a model. | Enter one and save. |
| That model name is not valid. Copy it from your provider. | It is too long or has odd characters. | Copy it from your provider. |
| A whole number of tokens, from 1000 up. Leave empty to use the default. | The context window box has another value. | Type a number of 1000 or more, or leave it empty. |
| The context window is a whole number of tokens, from 1000 up. | Same, checked when saving. | Type a number of 1000 or more. |
| A whole number of seconds, from 1 to 3600. | Time limit out of range. | Type 1 to 3600. |
| The command time limit is a whole number of seconds, from 1 to 3600. | Same, checked when saving. | Type 1 to 3600. |
| Use at most 100 patterns. | Too many test file patterns. | Remove some. |
| Use at most 100 test path patterns. | Same, checked when saving. | Remove some. |
| Patterns cannot hold control characters. Type them again. | Hidden characters were pasted. | Type them again. |
| Each pattern is at most 200 characters. | A line is too long. | Shorten it. |
| Each test path pattern must be 1 to 200 characters on one line. | Same, checked when saving. | Keep each between 1 and 200 characters. |
| A whole number up to …. Use 0 for no limit. | A budget box has another value. | Type a whole number, 0 for no limit. |
| A number of dollars, like 2.50. Use 0 for no limit. | The money box has another value. | Type a number such as 2.50. |
| A whole number from … to …. | A number is out of range. | Type one in the range shown. |
| Tokens per run: a whole number, 0 for no limit. | Checked when saving. | Type a whole number. |
| Cost per run: a number of dollars, 0 for no limit. | Checked when saving. | Type a number. |
| Steps per run: a whole number from 1 to 1000. | Checked when saving. | Type 1 to 1000. |
| Retries per task: a whole number from 0 to 20. | Checked when saving. | Type 0 to 20. |
| The approval switches must be on or off. | The saved request was malformed. | Close and reopen Karigar Settings. |
| Paste your key. | This provider needs a key. | Paste it. |
| Choose one of the listed providers. | The chosen provider type is unknown. | Pick from the list. |
| The address must start with http:// or https:// and contain no password, "?" or "#". Put your own details in place of any YOUR-... part. | The address is not usable. | Correct it. |
| Karigar: the address must start with http:// or https:// and contain no password, "?" or "#". Run the command again with a corrected address. | The address typed in the command is not usable. | Run the command again with a corrected address. |
| No key is saved for this address. Paste one and save. | The provider needs a key and none is stored for this address. | Paste the key and save. |
| No key is saved for this address: run "Karigar: Set API Key". | The same, from the command. | Run "Karigar: Set API Key". |
| That provider no longer exists. Close and reopen Karigar Settings. | It was removed while the form was open. | Close and reopen Karigar Settings. |
| Those settings are not valid. Close and reopen Karigar Settings, then try again. | The form sent something unreadable. | Reopen Karigar Settings and try again. |
| That role does not exist. Close and reopen Karigar Settings. | The form is out of date. | Reopen Karigar Settings. |
| Pick one of the listed models. | The chosen model is gone. | Pick another. |
| Choose auto, native or xml. | Unknown tool setting. | Pick one of the three. |
| This address is not encrypted (http), so others on the way could read your key and code. Test anyway only if you trust the network. | Testing would send your key without encryption. | Press Test anyway only on a network you trust. |
| Karigar: this address is not encrypted (http), so others on the way could read your key and code. | The same, from the command. | Go on only on a network you trust. |
| Something went wrong while testing. Try again. | An unexpected problem during the test. | Try again. |
| … did not work. … | A connection test failed; the reason follows. | Follow the reason shown. |
| Karigar: … did not work. …… | The same, from the command. | Follow the reason shown. |
| … did not work. …… | The same, with an extra hint. | Follow the reason and the hint. |
| Its address is not encrypted (http), so Karigar does not read the model list. Type the name. | The model list is not fetched over an open address. | Type the model name. |
| This provider cannot list models. Type the name. | The provider has no list. | Type the name. |
| The provider listed no models. Type the name. | The list was empty. | Type the name. |
| Karigar: … listed no models. Type the name in settings. | The same, from the command. | Type the name in settings. |
| The model list could not be read. Type the name instead. | The provider did not return a readable list. | Type the name instead. |
| Something went wrong. Nothing was lost; try again. | An unexpected problem in Settings. | Try again. |
| Something went wrong. Try again. | An unexpected problem in a command. | Try again. |
| That could not be saved. Try again. | VS Code refused the save. | Try again. |
| That did not work. Try again. | A remove or save failed without a reason. | Try again. |
| That could not be imported. Check the pasted text and try again. | The pasted settings were refused. | Check the text and try again. |
| The provider was saved but could not be found again. Open Settings. | The new provider is missing from settings. | Open Settings and check it. |
| … Open Karigar Settings to test this address. | The welcome card will not test an unencrypted address. | Open Settings and decide there. |
| That file is too big to be Karigar settings. Paste only the text you exported. | Far more text than an export. | Paste only the exported text. |
| That is not valid JSON. Paste the whole text you exported. | The text is cut or changed. | Paste the whole export again. |
| That does not look like a Karigar settings export (version 1). Paste the text from Export settings. | It is some other JSON. | Paste the text from Export settings. |
| The file has more than … providers. Remove some from the text. | Over the limit. | Remove some from the text. |
| The file has more than … model setups. Remove some from the text. | Over the limit. | Remove some from the text. |
| A provider in the file is not valid (check its id and address). | A broken id or address. | Fix it in the text. |
| The model setup "…" is not valid. Fix or remove it in the text. | A broken entry. | Fix or remove it. |
| The role "…" is not valid. Fix or remove it in the text. | A broken entry. | Fix or remove it. |
| The model setup "…" uses a provider that is not there. Fix or remove it in the text. | The file points at a missing provider. | Add the provider or remove the entry. |
| The role "…" uses a model setup that is not there. Fix or remove it in the text. | The file points at a missing setup. | Add it or remove the entry. |
| "…" stays off: an import cannot turn on skipping approvals. | Safety: imports never loosen approvals. | Switch it on yourself in Settings if you want it. |
| Your existing test file patterns are kept: an import can only add patterns. | Safety: an import can only add patterns. | Remove patterns yourself in Settings if needed. |

## Plug-in (MCP) servers

| What you see | Why | What to do |
|---|---|---|
| That server address cannot be used. Try an https address; http works only on this computer. | A key or your code could travel unprotected. | Use the https address the service gives. |
| The server refused the key. Open "Karigar: Manage MCP Servers" and set the key again. | The key is wrong, expired or lacks access. | Set the key again. |
| The server did not answer. Check that it is running and the address or command is right. | The server is off, the address is wrong, or the program stopped. Text in brackets is what it printed. | Start it, then start a new chat. |
| The server sent something that is not valid. Check that it is an MCP server. | The address is not an MCP server, or it reported a problem (shown in brackets). | Check the address. |
| That command cannot be run safely. Check it for quotes and symbols like & \| < > ^ % ! | On Windows those signs could run a second command. | Remove them, or start the server yourself and add it by address. |
| … plug-in server(s) in the setting "karigar.mcpServers" are not valid and were skipped. Check them or add them again. | The setting was edited by hand. | Run "Karigar: Add MCP Server". |
| Plug-in server "…" is not available. … | One server failed; the chat goes on without it. | Read the rest of the message. |
| It could not be started. Check its settings. | Something unexpected went wrong while starting it. | Check its address or command. |
| Only the first … plug-in tools are used. Turn off a server you do not need. | Too many tools confuse the model and cost tokens. | Turn a server off. |
| Not sent: it is too long to show the user. Send less at a time. | Karigar only sends to a plug-in what you can read in full. | Ask for smaller steps. |
| Not sent: it holds something that looks like a key or password. Leave it out. | A secret was about to go to a plug-in. | Nothing to do; check the file it came from. |

## From the editor (right-click)

| What you see | Why | What to do |
|---|---|---|
| Save the file first (Ctrl+S), then try again. | The file has changes that are not saved yet. | Save it. |
| Open a file of your project folder first. | No project file is in front of you. | Open one and try again. |
| That file is ignored or may hold secrets, so it was not sent. Pick another. | Karigar keeps such files away from the AI. | Pick another file. |
| That file is outside your project folder. Open the folder it belongs to. | Karigar works only inside the open folder. | Open that folder. |

## Debug bundle

| What you see | Why | What to do |
|---|---|---|
| The preview was closed, so nothing was saved. Run the command again. | You closed the preview tab. | Run the command again. |
| The debug bundle could not be made or saved. Try again, and look at the Karigar output panel for details. | A file could not be written. | Try again; see the Karigar output panel. |

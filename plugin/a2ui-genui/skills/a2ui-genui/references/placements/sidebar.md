# Placement: sidebar

## Use

- Take `sidebar` for a flow with a `context` trigger on a screen with a
  list or a record, such as "Select two entries".
- The container is the app's side panel or details pane of that screen, or a
  drawer that does not block the screen behind it. On a narrow layout, it is
  a sheet that opens from that screen.

## Request

The host starts one generation when the container shows with a selection,
and one when the context key changes. The context key is the screen and
the shape of the selection, such as `list:one` or `list:many`. With no
selection, the key is exactly `none`, with no screen part, whatever the form
of the other keys. The key `none` makes no request. The host builds the user
turn from this brief, with a new surface id for each generation:

```text
Show one surface for the side panel, in a block that starts with
surface("<surface id>"). Write no text outside the block. Screen: <screen>.
Selection: <the shape of the selection>. Bind <each data root> and show each
value. Offer only the controls for this task.
```

## Surface

Standing slot. The host writes into `$/context` of the surface the
selection, the screen data that the controls need, and the values that the
app keeps unique for each selected record, such as its id, as plain values.
With the key `none`, the container shows static content that says what to
select, not a surface.

## States

- No key: the container shows the app's normal content and one control
  that opens the key entry in the app's settings.
- Busy: the old content stays, and the busy signal shows.
- Error: the old content stays, and one retry control shows.
- No data: the key is `none`. The static content shows, with no request.

## Test

Find the container as the Mount heading says. Do the trigger's steps, open
the container, wait for the request and then until the busy signal ends,
and add these cases. They prove the logic of the context key. Give the test
a window in which the container is beside the content that the user selects
from. The sheet of the narrow layout is a second layout of the same logic.

1. A remount of the container makes no second request.
2. A change inside the context key reaches the surface with no request.
3. A new context key other than `none` makes exactly one new request, and
   the old surface is gone.
4. The key `none` makes no request, and the static content shows.

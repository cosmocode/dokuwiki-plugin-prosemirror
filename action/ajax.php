<?php

/**
 * DokuWiki Plugin prosemirror (Action Component)
 *
 * @license GPL 2 http://www.gnu.org/licenses/gpl-2.0.html
 * @author  Andreas Gohr <gohr@cosmocode.de>
 */

use dokuwiki\Logger;
use dokuwiki\ErrorHandler;
use dokuwiki\Extension\ActionPlugin;
use dokuwiki\Extension\EventHandler;
use dokuwiki\Extension\Event;
use dokuwiki\plugin\prosemirror\parser\ImageNode;
use dokuwiki\plugin\prosemirror\parser\RSSNode;
use dokuwiki\plugin\prosemirror\parser\LocalLinkNode;
use dokuwiki\plugin\prosemirror\parser\InternalLinkNode;
use dokuwiki\plugin\prosemirror\parser\LinkNode;

class action_plugin_prosemirror_ajax extends ActionPlugin
{
    /**
     * Registers a callback function for a given event
     *
     * @param EventHandler $controller DokuWiki's event controller object
     *
     * @return void
     */
    public function register(EventHandler $controller)
    {
        $controller->register_hook('AJAX_CALL_UNKNOWN', 'BEFORE', $this, 'handleAjax');
        $controller->register_hook('AJAX_CALL_UNKNOWN', 'BEFORE', $this, 'switchEditors');
    }

    /**
     * [Custom event handler which performs action]
     *
     * Event: AJAX_CALL_UNKNOWN
     *
     * @param Event $event event object by reference
     *
     * @return void
     */
    public function handleAjax(Event $event)
    {
        if ($event->data !== 'plugin_prosemirror') {
            return;
        }
        $event->preventDefault();
        $event->stopPropagation();

        global $INPUT, $ID;
        $ID = getID();
        if (!$this->mayEdit($ID)) {
            $this->sendError(403, $this->getLang('error:denied'));
            return;
        }

        $responseData = [];
        foreach ($INPUT->arr('actions') as $action) {
            switch ($action) {
                case 'resolveInternalLink':
                    $inner = $INPUT->str('inner');
                    $responseData[$action] = $this->resolveInternalLink($inner, $ID);
                    break;
                case 'resolveInterWikiLink':
                    $inner = $INPUT->str('inner');
                    [$shortcut, $reference] = explode('>', $inner);
                    $responseData[$action] = $this->resolveInterWikiLink($shortcut, $reference);
                    break;
                case 'resolveMedia':
                    $attrs = $INPUT->arr('attrs');
                    $responseData[$action] = [
                        'data-resolvedHtml' => ImageNode::resolveMedia(
                            $attrs['id'],
                            $attrs['title'],
                            $attrs['align'],
                            $attrs['width'],
                            $attrs['height'],
                            $attrs['cache'],
                            $attrs['linking']
                        )
                    ];
                    break;
                case 'resolveImageTitle':
                    $image = $INPUT->arr('image');
                    $responseData[$action] = [];
                    $responseData[$action]['data-resolvedImage'] = LinkNode::resolveImageTitle(
                        $ID,
                        $image['id'],
                        $image['title'],
                        $image['align'],
                        $image['width'],
                        $image['height'],
                        $image['cache']
                    );
                    break;
                case 'resolveRSS':
                    $attrs = json_decode($INPUT->str('attrs'), true);
                    $responseData[$action] = RSSNode::renderAttrsToHTML($attrs);
                    break;
                default:
                    Logger::getInstance(Logger::LOG_DEBUG)->log(
                        __FILE__ . ': ' . __LINE__,
                        'Unknown action: ' . $action
                    );
                    http_status(400, 'unknown action');
                    return;
            }
        }

        header('Content-Type: application/json');
        echo json_encode($responseData);
    }

    /**
     * Check that the current user may edit the given page
     *
     * @param string $id the page ID
     * @return bool
     */
    protected function mayEdit($id)
    {
        return auth_quickaclcheck($id) >= AUTH_EDIT;
    }

    /**
     * Send an error response that the editor scripts can show to the user
     *
     * @param int $status the HTTP status code
     * @param string $message the error message
     * @return void
     */
    protected function sendError($status, $message)
    {
        http_status($status);
        header('Content-Type: application/json');
        echo json_encode(['error' => $message]);
    }

    protected function resolveInterWikiLink($shortcut, $reference)
    {
        $xhtml_renderer = p_get_renderer('xhtml');
        $xhtml_renderer->interwiki = getInterwiki();

        $url = $xhtml_renderer->_resolveInterWiki($shortcut, $reference, $exits);
        return [
            'url' => $url,
            'resolvedClass' => 'interwikilink interwiki iw_' . $shortcut,
        ];
    }

    protected function resolveInternalLink($inner, $curId)
    {
        if ($inner[0] === '#') {
            return LocalLinkNode::resolveLocalLink($inner, $curId);
        }
        return InternalLinkNode::resolveLink($inner, $curId);
    }

    /**
     * [Custom event handler which performs action]
     *
     * Event: AJAX_CALL_UNKNOWN
     *
     * @param Event $event event object by reference
     *
     * @return void
     */
    public function switchEditors(Event $event)
    {
        if ($event->data !== 'plugin_prosemirror_switch_editors') {
            return;
        }
        $event->preventDefault();
        $event->stopPropagation();

        global $INPUT, $ID;
        $ID = getID();
        if (!$this->mayEdit($ID)) {
            $this->sendError(403, $this->getLang('error:denied'));
            return;
        }

        if ($INPUT->bool('getJSON')) {
            $text = $INPUT->str('data');
            /** @var \helper_plugin_prosemirror $helper */
            $helper = plugin_load('helper', 'prosemirror');
            $instructions = $helper->getInstructions($text);
            try {
                $prosemirrorJSON = p_render('prosemirror', $instructions, $info);
            } catch (Throwable $e) {
                $errorMsg = 'Rendering the page\'s syntax for the WYSIWYG editor failed: ';
                $errorMsg .= $e->getMessage();

                if ($helper->tryToLogErrorToSentry($e, ['text' => $text])) {
                    $errorMsg .= ' -- The error has been logged to Sentry.';
                } else {
                    ErrorHandler::logException($e);
                }

                $this->sendError(500, $errorMsg);
                return;
            }
            $responseData = [
                'json' => $prosemirrorJSON,
            ];
        } else {
            /** @var \helper_plugin_prosemirror $helper */
            $helper = plugin_load('helper', 'prosemirror');
            $json = $INPUT->str('data');
            try {
                $syntax = $helper->getSyntaxFromProsemirrorData($json);
            } catch (Throwable $e) {
                $errorMsg = 'Parsing the data generated by Prosemirror failed with message: "';
                $errorMsg .= $e->getMessage();
                $errorMsg .= '"';

                if ($helper->tryToLogErrorToSentry($e, ['json' => $json])) {
                    $errorMsg .= ' -- The error has been logged to Sentry.';
                } else {
                    ErrorHandler::logException($e);
                }

                $this->sendError(500, $errorMsg);
                return;
            }
            $responseData = [
                'text' => $syntax,
            ];
        }

        header('Content-Type: application/json');
        echo json_encode($responseData);
    }
}

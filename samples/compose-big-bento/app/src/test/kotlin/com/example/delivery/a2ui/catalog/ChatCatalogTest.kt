/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.example.delivery.a2ui.catalog

import androidx.a2ui.compose.ui.testing.A2uiTestController
import androidx.a2ui.compose.ui.testing.A2uiTestSurface
import androidx.a2ui.model.protocol.A2uiComponentPayload
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.v2.runComposeUiTest
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class ChatCatalogTest {
    /** Coil and Media3 would load these: a reply could show what is on the device, or probe it. */
    @Test
    fun mediaWithAUrlThatIsNotHttps_isNotLoaded_andReportsAnError() = runComposeUiTest {
        val controller =
            A2uiTestController(
                catalog = createCatalog(RuntimeEnvironment.getApplication()),
                initialComponents =
                    listOf(
                        A2uiComponentPayload(
                            id = "root",
                            type = "Column",
                            properties = mapOf("children" to listOf("image", "video", "audio")),
                        ),
                        A2uiComponentPayload(
                            id = "image",
                            type = "Image",
                            properties = mapOf("url" to "file:///data/local/tmp/photo.jpg"),
                        ),
                        A2uiComponentPayload(
                            id = "video",
                            type = "Video",
                            properties = mapOf("url" to "content://media/external/video/media/1"),
                        ),
                        A2uiComponentPayload(
                            id = "audio",
                            type = "AudioPlayer",
                            properties = mapOf("url" to "http://192.168.0.1/song.mp3"),
                        ),
                    ),
            )
        val surface = controller.start()
        setContent { MaterialTheme { A2uiTestSurface(surface) } }
        waitForIdle() // The media composes and reports,
        controller.waitForIdle() // and the errors go out.

        val errors = controller.outboundErrors.map { it.message }
        assertThat(errors).hasSize(3)
        errors.forEach { assertThat(it).endsWith("Only HTTPS URLs are loaded") }
    }
}
